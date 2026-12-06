import { type Env, PROJECTS, type ProjectConfig } from "./config";
import { createIssue, GitHubError } from "./github";
import { buildIssue } from "./issue";
import { USERNAME_HEADER, verify, type Profile } from "./minecraft";
import { MAX_BODY_BYTES, parseReport, ReportError } from "./report";

/**
 * Takes bug reports from mods' players and opens them as GitHub issues, holding the GitHub App's key so the mods
 * don't have to. One deployment serves every project in projects.json.
 *
 *   POST /v1/projects/<project>/reports   body: the report JSON (report.ts)
 *     201 {"id": "#123", "number": 123, "url": "https://github.com/..."}
 *     400 bad report, 401 Minecraft account check failed (when required), 404 unknown project,
 *     413 too large, 415 not JSON, 429 too many reports, 502 GitHub failed
 *   Errors are {"error": "<message>"}.
 */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handle(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;

const ROUTE = /^\/v1\/projects\/([a-z0-9_.-]+)\/reports\/?$/;

export async function handle(request: Request, env: Env, ctx: Pick<ExecutionContext, "waitUntil">,
                             fetcher: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/" && request.method === "GET") {
    return new Response("bug-report-relay\n", { headers: { "Content-Type": "text/plain" } });
  }
  const route = ROUTE.exec(url.pathname);
  if (!route) {
    return error(404, "Not found.");
  }
  if (request.method !== "POST") {
    return error(405, "Use POST.", { Allow: "POST" });
  }
  const projectId = route[1]!;
  const project: ProjectConfig | undefined = Object.hasOwn(PROJECTS, projectId) ? PROJECTS[projectId] : undefined;
  if (!project) {
    return error(404, `Unknown project "${projectId}".`);
  }
  if (!(request.headers.get("Content-Type") ?? "").toLowerCase().startsWith("application/json")) {
    return error(415, "Send the report as application/json.");
  }
  const declared = Number(request.headers.get("Content-Length") ?? "0");
  if (declared > MAX_BODY_BYTES) {
    return error(413, `Reports may be at most ${MAX_BODY_BYTES} bytes.`);
  }
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > MAX_BODY_BYTES) {
    return error(413, `Reports may be at most ${MAX_BODY_BYTES} bytes.`);
  }

  let report;
  try {
    report = parseReport(JSON.parse(new TextDecoder().decode(body)), Object.keys(project.categories));
  } catch (e) {
    return error(400, e instanceof ReportError ? e.message : "The report isn't valid JSON.");
  }

  // Limit by address before asking Mojang anything, then by account once known.
  const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (!(await env.SENDER_LIMIT.limit({ key: `${projectId}:ip:${address}` })).success) {
    return error(429, "Too many reports. Try again later.");
  }
  let profile: Profile | null = null;
  const username = request.headers.get(USERNAME_HEADER);
  if (project.minecraftAuth !== "off" && username) {
    profile = await verify(username, body, fetcher).catch(() => null);
  }
  if (project.minecraftAuth === "required" && !profile) {
    return error(401, "The Minecraft account check failed. Reports need a Minecraft account signed in online.");
  }
  if (profile && !(await env.SENDER_LIMIT.limit({ key: `${projectId}:mc:${profile.id}` })).success) {
    return error(429, "Too many reports. Try again later.");
  }
  if (!(await env.PROJECT_LIMIT.limit({ key: projectId })).success) {
    return error(429, "Too many reports right now. Try again later.");
  }

  const issue = buildIssue(project, report, { verifiedName: profile?.name ?? null });
  let created;
  try {
    created = await createIssue(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY, project.repo, issue, fetcher);
  } catch (e) {
    console.error(`Opening an issue for ${projectId} failed`, e);
    const status = e instanceof GitHubError && e.status === 403 ? 429 : 502;
    return error(status, status === 429 ? "GitHub is limiting new issues. Try again later." :
      "The report couldn't be filed. Try again later.");
  }

  const webhook = project.discordWebhookSecret ? env[project.discordWebhookSecret] : undefined;
  if (typeof webhook === "string" && webhook.length > 0) {
    ctx.waitUntil(notifyDiscord(webhook, project, issue.title, created.url, fetcher));
  }
  return json(201, { id: `#${created.number}`, number: created.number, url: created.url });
}

/** Posts a link to the new issue; mentions are off so a report can't ping anyone. Failures are only logged. */
async function notifyDiscord(webhook: string, project: ProjectConfig, title: string, url: string,
                             fetcher: typeof fetch): Promise<void> {
  try {
    const response = await fetcher(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: `New ${project.name} report: [${title.replace(/[[\]]/g, "")}](<${url}>)`,
        allowed_mentions: { parse: [] },
      }),
    });
    if (!response.ok) {
      console.error(`Discord notification failed: ${response.status}`);
    }
  } catch (e) {
    console.error("Discord notification failed", e);
  }
}

function json(status: number, value: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

function error(status: number, message: string, headers: Record<string, string> = {}): Response {
  return json(status, { error: message }, headers);
}
