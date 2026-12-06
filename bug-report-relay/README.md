# bug-report-relay

A Cloudflare Worker that takes bug reports sent from inside a mod and opens them as GitHub issues. It holds the
GitHub App's key, so the mods never ship a token: the most anyone can do with the relay's address is send reports,
which are checked, rate limited and labelled `from-game`.

One deployment serves every mod listed in [`src/projects.json`](src/projects.json).

```
game ──POST report JSON──▶ relay ──▶ (Mojang: is this a real account?) ──▶ GitHub: open issue
     ◀── {"id": "#123", "url": ...} ──┘                                   └─▶ (optional) Discord: link
```

## Adding a mod

Add an entry to `src/projects.json` and deploy (`npm run deploy`):

```json
"my_mod": {
  "name": "My Mod",
  "repo": "owner/my-mod",
  "labels": ["from-game", "needs-triage"],
  "categories": { "crash": "crash", "bug": "bug", "other": null },
  "minecraftAuth": "optional",
  "discordWebhookSecret": "MY_MOD_DISCORD"
}
```

| Field | Meaning |
|---|---|
| `name` | Shown at the bottom of each issue. |
| `repo` | Where issues go. The GitHub App must be installed on it. |
| `labels` | Labels every issue gets. |
| `categories` | The report kinds the mod sends, each with its label (`null` for none). Other kinds are refused. |
| `minecraftAuth` | `required`, `optional` or `off`; see [Minecraft account check](#minecraft-account-check). |
| `discordWebhookSecret` | Optional: name of a Worker secret with a Discord webhook URL; each new issue's link is posted there. |

GitHub creates missing labels when an issue first uses them; create them yourself first to pick colours.

## What the mod sends

`POST https://<relay>/v1/projects/<project>/reports` with `Content-Type: application/json`:

```json
{
  "format": 1,
  "category": "crash",
  "title": "Robot deletes itself",
  "happened": "What the player saw, in their words.",
  "expected": "optional",
  "steps": "optional",
  "game": { "version": "1.2.0", "minecraft": "1.20.1", "forge": "47.4.13", "java": "...", "os": "...",
            "mods": ["forge 47.4.13", "..."] },
  "log": ["last lines of the log, scrubbed of personal data", "..."],
  "crash": ["start of the crash report, scrubbed", "..."],
  "player": "Steve"
}
```

Only `format`, `category`, `title` (3-200 characters) and `happened` (up to 4000) are required. `game` values are
strings (known keys get nice names in the issue: version, minecraft, forge, neoforge, fabric, java, os, memory, cpu,
gpu, opengl, world, language). `log` and `crash` are at most 1000 lines of 1000 characters; the issue keeps as much
as fits (newest log lines, first crash lines). Include `player` only if the player chose to. The whole body may be
512 KiB.

Answers are JSON:

| Status | Body | When |
|---|---|---|
| 201 | `{"id": "#123", "number": 123, "url": "..."}` | Issue opened. Show the player the id and link. |
| 400 | `{"error": "..."}` | The report is wrong (the message says how). |
| 401 | `{"error": "..."}` | `minecraftAuth: required` and the check failed. |
| 404 / 405 / 413 / 415 | `{"error": "..."}` | Unknown project, not POST, too large, not JSON. |
| 429 | `{"error": "..."}` | Too many reports from this player or for this mod; try later. |
| 502 | `{"error": "..."}` | GitHub failed; the player should keep their draft and try later. |

Scrub personal data in the game before sending, and show the player the exact JSON before they send it: the issue
is public.

### Minecraft account check

Proves a report comes from a real Minecraft account, the way a server checks a joining player, without the relay
seeing the player's login. Before sending, the mod tells Mojang the player is joining a "server" whose id is the
lowercase hex SHA-1 of the exact bytes it is about to send, then sends the player's name in `X-Minecraft-Username`:

```java
byte[] body = json.getBytes(StandardCharsets.UTF_8);
String serverId = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-1").digest(body));
Minecraft minecraft = Minecraft.getInstance();
minecraft.getMinecraftSessionService().joinServer(minecraft.getUser().getGameProfile(),
        minecraft.getUser().getAccessToken(), serverId);   // off the render thread; throws when offline
// then POST body with header X-Minecraft-Username: minecraft.getUser().getName()
```

The relay asks Mojang's `hasJoined` for that name and id. Verified reports are rate limited per account instead of
per address, and the issue says the account was verified. With `optional`, reports without the header (offline or
dev accounts) are still taken; with `required` they get 401.

## Setting it up

### 1. GitHub App (once)

1. GitHub → Settings → Developer settings → GitHub Apps → **New GitHub App**.
2. Any name (it's shown as the issues' author, `<name>[bot]`) and homepage URL. Untick **Webhook → Active**.
3. Permissions → Repository → **Issues: Read and write**. Nothing else.
4. "Where can this GitHub App be installed?": **Only on this account**. Create it.
5. Note the **App ID**; under **Private keys** generate one and keep the `.pem`.
6. **Install App** → your account → **Only select repositories** → each mod's repo. Add repos here later as
   you add mods.

### 2. Cloudflare (once)

```sh
npm install                      # at the repo root
cd bug-report-relay
npx wrangler login
npx wrangler secret put GITHUB_APP_ID                  # the App ID
npx wrangler secret put GITHUB_APP_PRIVATE_KEY < key.pem
npm run deploy                   # prints https://bug-report-relay.<you>.workers.dev
```

Optional Discord links: `npx wrangler secret put MY_MOD_DISCORD` with a webhook URL (Discord channel → Edit →
Integrations → Webhooks), and `discordWebhookSecret` in the project.

### 3. The mod

Point its report URL at `https://bug-report-relay.<you>.workers.dev/v1/projects/<project>/reports`.

## Developing

```sh
npm test          # unit tests (vitest)
npm run check     # type check + wrangler build
npm run dev       # local server; put GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY in .dev.vars (git-ignored)
```

Rate limits are in `wrangler.toml`: per sender 3 a minute (Cloudflare's rate limiter counts per 10 or 60 seconds),
per project 20 a minute, which keeps a flood under GitHub's limits for creating content. Player text is quoted
and `@mentions` are defused so reports can't ping people; Discord posts allow no mentions.
