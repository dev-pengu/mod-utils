import { generateKeyPairSync, verify } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { appJwt, clearTokenCache, createIssue } from "../src/github";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pkcs1 = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const pkcs8 = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

function decode(part: string): unknown {
  return JSON.parse(Buffer.from(part, "base64url").toString());
}

describe("appJwt", () => {
  it.each([["PKCS#1", pkcs1], ["PKCS#8", pkcs8], ["escaped newlines", pkcs1.replace(/\n/g, "\\n")]])(
    "signs with a %s key", async (_, pem) => {
      const jwt = await appJwt("1234", pem, 1_700_000_000_000);
      const [header, payload, signature] = jwt.split(".");
      expect(decode(header!)).toEqual({ alg: "RS256", typ: "JWT" });
      expect(decode(payload!)).toEqual({ iat: 1_699_999_940, exp: 1_700_000_540, iss: "1234" });
      expect(verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), publicKey,
        Buffer.from(signature!, "base64url"))).toBe(true);
    });
});

describe("createIssue", () => {
  beforeEach(clearTokenCache);

  it("gets a token limited to the repo, opens the issue and reuses the token", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("/repos/me/test/installation")) return Response.json({ id: 7 });
      if (url.endsWith("/app/installations/7/access_tokens")) {
        return Response.json({ token: "tok", expires_at: new Date(Date.now() + 3600_000).toISOString() });
      }
      if (url.endsWith("/repos/me/test/issues")) {
        return Response.json({ number: 12, html_url: "https://github.com/me/test/issues/12" }, { status: 201 });
      }
      return new Response("?", { status: 500 });
    }) as typeof fetch;
    const issue = { title: "t", body: "b", labels: ["x"] };

    expect(await createIssue("1", pkcs1, "me/test", issue, fetcher))
      .toEqual({ number: 12, url: "https://github.com/me/test/issues/12" });
    expect(JSON.parse(calls[1]!.init!.body as string))
      .toEqual({ repositories: ["test"], permissions: { issues: "write" } });
    expect((calls[2]!.init!.headers as Record<string, string>).Authorization).toBe("token tok");
    expect(JSON.parse(calls[2]!.init!.body as string)).toEqual(issue);

    await createIssue("1", pkcs1, "me/test", issue, fetcher);
    expect(calls.map(call => call.url.split("github.com")[1])).toEqual([
      "/repos/me/test/installation", "/app/installations/7/access_tokens", "/repos/me/test/issues",
      "/repos/me/test/issues",
    ]);
  });
});
