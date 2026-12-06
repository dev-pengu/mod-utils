import type { Issue } from "./issue";
import { base64Url, privateKeyToPkcs8 } from "./pem";

const API = "https://api.github.com";
const USER_AGENT = "mod-utils-bug-report-relay";

export class GitHubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface CreatedIssue {
  number: number;
  url: string;
}

/** Installation tokens by repository, reused while the isolate lives; they last an hour. */
const tokens = new Map<string, { token: string; expires: number }>();

/**
 * Opens the issue as the GitHub App. The App needs "Issues: read and write" and must be installed on the repo;
 * each token asked for is limited to that repo and to issues.
 */
export async function createIssue(appId: string, privateKey: string, repo: string, issue: Issue,
                                  fetcher: typeof fetch = fetch): Promise<CreatedIssue> {
  const token = await installationToken(appId, privateKey, repo, fetcher);
  const response = await fetcher(`${API}/repos/${repo}/issues`, {
    method: "POST",
    headers: headers(`token ${token}`),
    body: JSON.stringify(issue),
  });
  if (response.status !== 201) {
    throw new GitHubError(`Creating the issue failed: ${response.status} ${await response.text()}`,
      response.status);
  }
  const created = await response.json() as { number: number; html_url: string };
  return { number: created.number, url: created.html_url };
}

async function installationToken(appId: string, privateKey: string, repo: string,
                                 fetcher: typeof fetch): Promise<string> {
  const cached = tokens.get(repo);
  if (cached && cached.expires > Date.now() + 5 * 60_000) {
    return cached.token;
  }
  const jwt = await appJwt(appId, privateKey);
  const installation = await fetcher(`${API}/repos/${repo}/installation`, { headers: headers(`Bearer ${jwt}`) });
  if (!installation.ok) {
    throw new GitHubError(`The GitHub App isn't installed on ${repo}: ${installation.status}`, installation.status);
  }
  const { id } = await installation.json() as { id: number };
  const name = repo.split("/")[1];
  const response = await fetcher(`${API}/app/installations/${id}/access_tokens`, {
    method: "POST",
    headers: headers(`Bearer ${jwt}`),
    body: JSON.stringify({ repositories: [name], permissions: { issues: "write" } }),
  });
  if (!response.ok) {
    throw new GitHubError(`Getting an installation token failed: ${response.status}`, response.status);
  }
  const { token, expires_at } = await response.json() as { token: string; expires_at: string };
  tokens.set(repo, { token, expires: Date.parse(expires_at) });
  return token;
}

/** The App's own token: a JWT signed with its private key, valid for 9 minutes (GitHub allows 10). */
export async function appJwt(appId: string, privateKey: string, now = Date.now()): Promise<string> {
  const seconds = Math.floor(now / 1000);
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  // Issued a minute early, in case GitHub's clock is behind.
  const payload = base64Url(JSON.stringify({ iat: seconds - 60, exp: seconds + 540, iss: appId }));
  const key = await crypto.subtle.importKey("pkcs8", privateKeyToPkcs8(privateKey),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key,
    new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${base64Url(new Uint8Array(signature))}`;
}

function headers(authorization: string): Record<string, string> {
  return {
    Authorization: authorization,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": USER_AGENT,
    "Content-Type": "application/json",
  };
}

/** For tests. */
export function clearTokenCache(): void {
  tokens.clear();
}
