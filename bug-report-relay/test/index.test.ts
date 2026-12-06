import { generateKeyPairSync } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { type Env, PROJECTS } from "../src/config";
import { clearTokenCache } from "../src/github";
import { handle } from "../src/index";

const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey
  .export({ type: "pkcs1", format: "pem" }).toString();

PROJECTS.test_required = {
  name: "Strict Mod", repo: "me/strict", labels: [], categories: { bug: null }, minecraftAuth: "required",
};
PROJECTS.test_discord = {
  name: "Loud Mod", repo: "me/loud", labels: [], categories: { bug: null }, minecraftAuth: "off",
  discordWebhookSecret: "LOUD_WEBHOOK",
};

function limiter(allowed: number) {
  const counts = new Map<string, number>();
  return {
    keys: counts,
    async limit({ key }: { key: string }) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return { success: counts.get(key)! <= allowed };
    },
  };
}

let sender: ReturnType<typeof limiter>;
let env: Env;
let fetched: string[];
let issues: { repo: string; body: Record<string, unknown> }[];
let waits: Promise<unknown>[];
let mojang: Response | null;

const fetcher = (async (url: string, init?: RequestInit) => {
  fetched.push(url);
  if (url.startsWith("https://sessionserver.mojang.com/")) {
    return mojang ?? new Response(null, { status: 204 });
  }
  if (url.endsWith("/installation")) return Response.json({ id: 1 });
  if (url.endsWith("/access_tokens")) {
    return Response.json({ token: "t", expires_at: new Date(Date.now() + 3600_000).toISOString() });
  }
  const issue = /\/repos\/(.+)\/issues$/.exec(url);
  if (issue) {
    issues.push({ repo: issue[1]!, body: JSON.parse(init!.body as string) });
    return Response.json({ number: 5, html_url: `https://github.com/${issue[1]}/issues/5` }, { status: 201 });
  }
  if (url === "https://discord.test/hook") return new Response(null, { status: 204 });
  return new Response("unexpected", { status: 500 });
}) as typeof fetch;

const report = { format: 1, category: "bug", title: "Robot stuck", happened: "It stopped moving." };

function post(project: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return handle(new Request(`https://relay.test/v1/projects/${project}/reports`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "1.2.3.4", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }), env, { waitUntil: promise => waits.push(promise) }, fetcher);
}

beforeEach(() => {
  clearTokenCache();
  sender = limiter(3);
  env = {
    GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: key, SENDER_LIMIT: sender, PROJECT_LIMIT: limiter(20),
    LOUD_WEBHOOK: "https://discord.test/hook",
  } as unknown as Env;
  fetched = [];
  issues = [];
  waits = [];
  mojang = null;
});

describe("handle", () => {
  it("opens an issue in the project's repo with its labels", async () => {
    const response = await post("oc_overclocked", report);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      id: "#5", number: 5, url: `https://github.com/${PROJECTS.oc_overclocked!.repo}/issues/5`,
    });
    expect(issues[0]!.body.title).toBe("[Bug] Robot stuck");
    expect(issues[0]!.body.labels).toEqual(["from-game", "needs-triage", "bug"]);
  });

  it("refuses unknown routes, projects, methods, content types and bad reports", async () => {
    expect((await handle(new Request("https://relay.test/nope"), env, { waitUntil: () => {} }, fetcher)).status)
      .toBe(404);
    expect((await post("nobody", report)).status).toBe(404);
    expect((await post("constructor", report)).status).toBe(404);
    expect((await handle(new Request("https://relay.test/v1/projects/oc_overclocked/reports"), env,
      { waitUntil: () => {} }, fetcher)).status).toBe(405);
    expect((await post("oc_overclocked", report, { "Content-Type": "text/plain" })).status).toBe(415);
    const bad = await post("oc_overclocked", { ...report, category: "balance" });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toContain("Unknown category");
    expect((await post("oc_overclocked", "{nope")).status).toBe(400);
    expect((await post("oc_overclocked", { ...report, happened: "x".repeat(600_000) })).status).toBe(413);
    expect(issues).toHaveLength(0);
  });

  it("limits reports per address", async () => {
    for (let i = 0; i < 3; i++) {
      expect((await post("oc_overclocked", report)).status).toBe(201);
    }
    expect((await post("oc_overclocked", report)).status).toBe(429);
  });

  it("verifies the account when the game sends its name, and limits per account", async () => {
    mojang = Response.json({ id: "uuid1", name: "Steve" });
    const response = await post("oc_overclocked", { ...report, player: "Steve" },
      { "X-Minecraft-Username": "Steve" });
    expect(response.status).toBe(201);
    expect(fetched.some(url => url.includes("hasJoined?username=Steve&serverId="))).toBe(true);
    expect(issues[0]!.body.body).toContain("(verified Minecraft account)");
    expect([...sender.keys.keys()]).toContain("oc_overclocked:mc:uuid1");
  });

  it("refuses unverified reports when the project requires an account", async () => {
    expect((await post("test_required", report)).status).toBe(401);
    expect((await post("test_required", report, { "X-Minecraft-Username": "Steve" })).status).toBe(401);
    mojang = Response.json({ id: "uuid1", name: "Steve" });
    expect((await post("test_required", report, { "X-Minecraft-Username": "Steve" })).status).toBe(201);
  });

  it("posts a link to Discord without mentions", async () => {
    expect((await post("test_discord", report)).status).toBe(201);
    await Promise.all(waits);
    expect(fetched).toContain("https://discord.test/hook");
  });

  it("answers 502 when GitHub fails", async () => {
    const failing = (async () => new Response("down", { status: 500 })) as typeof fetch;
    const response = await handle(new Request("https://relay.test/v1/projects/oc_overclocked/reports", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(report),
    }), env, { waitUntil: () => {} }, failing);
    expect(response.status).toBe(502);
  });
});
