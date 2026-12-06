import projectsJson from "./projects.json";

/**
 * How a report's sender is checked with Mojang (see minecraft.ts):
 * - "required": reports without a valid check are refused (401).
 * - "optional": checked if the game sent the header; the issue says whether the account was verified.
 * - "off": never checked.
 */
export type MinecraftAuth = "required" | "optional" | "off";

/** One mod whose players can send reports. Keyed by an id used in the URL: /v1/projects/<id>/reports. */
export interface ProjectConfig {
  /** The mod's name, shown in the issue. */
  name: string;
  /** The GitHub repository issues are opened in, "owner/name". The GitHub App must be installed on it. */
  repo: string;
  /** Labels every report's issue gets. */
  labels: string[];
  /** The report kinds the mod sends, each with the label its issues get, or null for none. */
  categories: Record<string, string | null>;
  minecraftAuth: MinecraftAuth;
  /**
   * Optional: the name of a Worker secret holding a Discord webhook URL; a link to each new issue is posted
   * there. Set it with `wrangler secret put <name>`.
   */
  discordWebhookSecret?: string;
}

export const PROJECTS: Record<string, ProjectConfig> = projectsJson as Record<string, ProjectConfig>;

export interface Env {
  /** The GitHub App's id (a number, as a string). */
  GITHUB_APP_ID: string;
  /** The GitHub App's private key, the .pem GitHub gives (PKCS#1) or PKCS#8. */
  GITHUB_APP_PRIVATE_KEY: string;
  /** Few reports per sender (Minecraft account, else IP address) and project. */
  SENDER_LIMIT: RateLimit;
  /** A cap per project, keeping a flood under GitHub's limits for creating content. */
  PROJECT_LIMIT: RateLimit;
  /** Discord webhook secrets named by projects' discordWebhookSecret. */
  [secret: string]: unknown;
}
