/**
 * Checks a report came from a real Minecraft account, the way a server checks a joining player, without the relay
 * ever seeing the player's login. Before sending, the game tells Mojang the player is joining a "server" whose id is
 * the SHA-1 of the report's bytes (MinecraftSessionService.joinServer); the relay then asks Mojang whether that
 * player joined that id. The id ties the check to this one report, so it can't be reused for another.
 */
export const USERNAME_HEADER = "X-Minecraft-Username";

const SESSION_SERVER = "https://sessionserver.mojang.com/session/minecraft/hasJoined";

export interface Profile {
  /** The account's id, without dashes. */
  id: string;
  name: string;
}

/** The "server" id for a report: the lowercase hex SHA-1 of its bytes, as sent. */
export async function serverId(body: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", body));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

/** The account if Mojang confirms the player joined for this report, else null. */
export async function verify(username: string, body: Uint8Array,
                             fetcher: typeof fetch = fetch): Promise<Profile | null> {
  if (!/^[A-Za-z0-9_]{1,16}$/.test(username)) {
    return null;
  }
  const id = await serverId(body);
  const response = await fetcher(`${SESSION_SERVER}?username=${encodeURIComponent(username)}&serverId=${id}`);
  if (response.status !== 200) {
    return null;
  }
  const profile = await response.json() as Partial<Profile>;
  return typeof profile.id === "string" && typeof profile.name === "string"
    ? { id: profile.id, name: profile.name }
    : null;
}
