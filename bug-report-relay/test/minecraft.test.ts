import { describe, expect, it } from "vitest";
import { serverId, verify } from "../src/minecraft";

const body = new TextEncoder().encode("abc");

describe("minecraft", () => {
  it("uses the body's SHA-1 as the server id", async () => {
    expect(await serverId(body)).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
  });

  it("asks Mojang about this report and reads the profile", async () => {
    let asked = "";
    const fetcher = (async (url: string) => {
      asked = url;
      return Response.json({ id: "abc123", name: "Steve" });
    }) as typeof fetch;
    expect(await verify("Steve", body, fetcher)).toEqual({ id: "abc123", name: "Steve" });
    expect(asked).toBe("https://sessionserver.mojang.com/session/minecraft/hasJoined?username=Steve" +
      "&serverId=a9993e364706816aba3e25717850c26c9cd0d89d");
  });

  it("is null when Mojang says no or the name is odd", async () => {
    const noContent = (async () => new Response(null, { status: 204 })) as typeof fetch;
    expect(await verify("Steve", body, noContent)).toBeNull();
    expect(await verify("bad name&x=1", body, noContent)).toBeNull();
  });
});
