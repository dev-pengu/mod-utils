import type { ProjectConfig } from "./config";
import type { Report } from "./report";

/** GitHub refuses issue bodies over 65536 characters; this leaves room. */
export const MAX_BODY = 60000;
const MAX_TITLE = 256;

export interface Issue {
  title: string;
  body: string;
  labels: string[];
}

/** Who sent the report, as far as the relay knows. */
export interface Sender {
  /** The Minecraft name Mojang confirmed, or null if not checked or not verified. */
  verifiedName: string | null;
}

const NAMES: Record<string, string> = {
  version: "Version",
  minecraft: "Minecraft",
  forge: "Forge",
  neoforge: "NeoForge",
  fabric: "Fabric",
  java: "Java",
  os: "OS",
  memory: "Memory",
  cpu: "CPU",
  gpu: "GPU",
  opengl: "OpenGL",
  world: "World",
  language: "Language",
};

/** The issue for a report: the player's words quoted, then game data, mods and logs folded away. */
export function buildIssue(project: ProjectConfig, report: Report, sender: Sender): Issue {
  const kind = report.category.charAt(0).toUpperCase() + report.category.slice(1);
  const title = truncate(`[${kind}] ${neutralize(singleLine(report.title))}`, MAX_TITLE);

  const labels = [...project.labels];
  const categoryLabel = project.categories[report.category];
  if (categoryLabel) labels.push(categoryLabel);

  // Logs, then crash lines, then the mod list are trimmed until the body fits.
  let log = report.log;
  let crash = report.crash;
  let mods = report.mods;
  let body = render(project, report, sender, log, crash, mods);
  while (body.length > MAX_BODY) {
    if (log && log.length > 0) {
      log = log.slice(Math.ceil(log.length / 4) || 1);
    } else if (crash && crash.length > 0) {
      crash = crash.slice(0, Math.floor(crash.length * 3 / 4));
    } else if (mods && mods.length > 0) {
      mods = mods.slice(0, Math.floor(mods.length * 3 / 4));
    } else {
      body = body.slice(0, MAX_BODY - 20) + "\n\n*(cut off)*\n";
      break;
    }
    body = render(project, report, sender, log, crash, mods);
  }
  return { title, body, labels };
}

function render(project: ProjectConfig, report: Report, sender: Sender, log?: string[], crash?: string[],
                mods?: string[]): string {
  const parts: string[] = [];
  parts.push(`### What happened\n\n${quote(report.happened)}`);
  if (report.expected) parts.push(`### What was expected\n\n${quote(report.expected)}`);
  if (report.steps) parts.push(`### Steps to reproduce\n\n${quote(report.steps)}`);

  if (report.game && Object.keys(report.game).length > 0) {
    const rows = Object.entries(report.game)
      .map(([key, value]) => `| ${cell(NAMES[key] ?? key)} | ${cell(value)} |`);
    parts.push(`### Game\n\n| | |\n|---|---|\n${rows.join("\n")}`);
  }
  if (mods && report.mods) {
    parts.push(details(`Mods (${report.mods.length}${trimmed(mods, report.mods)})`, mods));
  }
  if (crash && report.crash) {
    parts.push(details(`Crash report${trimmed(crash, report.crash, "first")}`, crash));
  }
  if (log && report.log) {
    parts.push(details(`Log (last ${log.length} lines${trimmed(log, report.log)})`, log));
  }

  const from = report.player
    ? sender.verifiedName && sender.verifiedName.toLowerCase() === report.player.toLowerCase()
      ? `player \`${report.player}\` (verified Minecraft account)`
      : `player \`${report.player}\` (name given by the player, not verified)`
    : sender.verifiedName ? "a player with a verified Minecraft account" : "a player";
  const version = report.game?.version ? ` ${cell(report.game.version)}` : "";
  parts.push(`---\n<sub>Sent from ${cell(project.name)}${version}'s in-game bug report by ${from}.</sub>`);
  return parts.join("\n\n") + "\n";
}

function trimmed(shown: string[], all: string[], which = "last"): string {
  return shown.length < all.length ? `, ${which} ${shown.length} of ${all.length} shown` : "";
}

function details(summary: string, lines: string[]): string {
  const text = lines.join("\n");
  const fence = fenceFor(text);
  return `<details><summary>${escapeHtml(summary)}</summary>\n\n${fence}text\n${text}\n${fence}\n\n</details>`;
}

/** A code fence longer than any run of backticks in the text, so the text can't close it. */
export function fenceFor(text: string): string {
  const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), match => match[0].length));
  return "`".repeat(Math.max(3, longest + 1));
}

/**
 * The player's text as a block quote: their Markdown still shows, but an unclosed code block or the like ends with
 * the quote instead of swallowing the rest of the issue.
 */
function quote(text: string): string {
  return neutralize(text).split(/\r?\n/).map(line => line.length > 0 ? `> ${line}` : ">").join("\n");
}

/** Stops @mentions in what players write from pinging GitHub users or teams. */
export function neutralize(text: string): string {
  return text.replace(/@(?=[A-Za-z0-9])/g, "@​");
}

function cell(text: string): string {
  return escapeHtml(neutralize(singleLine(text))).replace(/\|/g, "\\|");
}

function singleLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max - 3) + "...";
}
