/**
 * A report as the game sends it (format 1). Mods only need to send this JSON; everything else is configured per
 * project. Optional parts are left out, not empty.
 *
 * {
 *   "format": 1,
 *   "category": "crash",                 // one of the project's categories
 *   "title": "...",                      // 3-200 characters
 *   "happened": "...",                   // up to 4000
 *   "expected": "...", "steps": "...",   // optional, up to 2000 each
 *   "game": { "version": "...", ..., "mods": ["<id> <version>", ...] },  // optional; string values
 *   "log": ["...", ...], "crash": ["...", ...],                           // optional lines
 *   "player": "Name"                     // optional, only if the player chose to include it
 * }
 */
export interface Report {
  category: string;
  title: string;
  happened: string;
  expected?: string;
  steps?: string;
  game?: Record<string, string>;
  mods?: string[];
  log?: string[];
  crash?: string[];
  player?: string;
}

export const FORMAT = 1;
export const MAX_BODY_BYTES = 512 * 1024;

const LIMITS = {
  titleMin: 3,
  title: 200,
  happened: 4000,
  detail: 2000,
  gameEntries: 40,
  gameKey: 40,
  gameValue: 500,
  mods: 1500,
  mod: 200,
  lines: 1000,
  line: 1000,
};

export class ReportError extends Error {}

/** Checks the JSON is a report with one of the categories; throws ReportError saying what's wrong. */
export function parseReport(json: unknown, categories: string[]): Report {
  if (!isObject(json)) {
    throw new ReportError("The report must be a JSON object.");
  }
  if (json.format !== FORMAT) {
    throw new ReportError(`Unsupported format ${String(json.format)}; this service takes format ${FORMAT}.`);
  }
  const category = text(json, "category", 1, 40);
  if (!categories.includes(category)) {
    throw new ReportError(`Unknown category "${category}"; expected one of ${categories.join(", ")}.`);
  }
  const report: Report = {
    category,
    title: text(json, "title", LIMITS.titleMin, LIMITS.title),
    happened: text(json, "happened", 1, LIMITS.happened),
  };
  const expected = optionalText(json, "expected", LIMITS.detail);
  if (expected) report.expected = expected;
  const steps = optionalText(json, "steps", LIMITS.detail);
  if (steps) report.steps = steps;

  if (json.game !== undefined) {
    if (!isObject(json.game)) {
      throw new ReportError("\"game\" must be an object.");
    }
    const game: Record<string, string> = {};
    let entries = 0;
    for (const [key, value] of Object.entries(json.game)) {
      if (key === "mods") {
        report.mods = lines(value, "game.mods", LIMITS.mods, LIMITS.mod);
        continue;
      }
      if (++entries > LIMITS.gameEntries) {
        throw new ReportError(`"game" may have at most ${LIMITS.gameEntries} entries.`);
      }
      if (typeof value !== "string" || key.length > LIMITS.gameKey || value.length > LIMITS.gameValue) {
        throw new ReportError(`"game.${key.slice(0, LIMITS.gameKey)}" must be a string of at most ` +
          `${LIMITS.gameValue} characters.`);
      }
      game[key] = value;
    }
    report.game = game;
  }
  if (json.log !== undefined) report.log = lines(json.log, "log", LIMITS.lines, LIMITS.line);
  if (json.crash !== undefined) report.crash = lines(json.crash, "crash", LIMITS.lines, LIMITS.line);
  if (json.player !== undefined) {
    if (typeof json.player !== "string" || !/^[A-Za-z0-9_]{1,16}$/.test(json.player)) {
      throw new ReportError("\"player\" must be a Minecraft name.");
    }
    report.player = json.player;
  }
  return report;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(json: Record<string, unknown>, key: string, min: number, max: number): string {
  const value = json[key];
  if (typeof value !== "string") {
    throw new ReportError(`"${key}" must be a string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw new ReportError(`"${key}" must be ${min} to ${max} characters long.`);
  }
  return trimmed;
}

function optionalText(json: Record<string, unknown>, key: string, max: number): string | undefined {
  return json[key] === undefined ? undefined : text(json, key, 0, max) || undefined;
}

function lines(value: unknown, key: string, maxLines: number, maxLength: number): string[] {
  if (!Array.isArray(value) || value.length > maxLines) {
    throw new ReportError(`"${key}" must be a list of at most ${maxLines} lines.`);
  }
  for (const line of value) {
    if (typeof line !== "string" || line.length > maxLength) {
      throw new ReportError(`"${key}" lines must be strings of at most ${maxLength} characters.`);
    }
  }
  return value as string[];
}
