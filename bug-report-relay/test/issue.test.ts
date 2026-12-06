import { describe, expect, it } from "vitest";
import type { ProjectConfig } from "../src/config";
import { buildIssue, fenceFor, MAX_BODY, neutralize } from "../src/issue";
import type { Report } from "../src/report";

const project: ProjectConfig = {
  name: "Test Mod", repo: "me/test", labels: ["from-game"],
  categories: { crash: "crash", bug: "bug", other: null }, minecraftAuth: "optional",
};
const report: Report = { category: "crash", title: "Game @crashes", happened: "Boom\n```\nunclosed", steps: "1. a" };

describe("buildIssue", () => {
  it("titles, labels and quotes the player's text", () => {
    const issue = buildIssue(project, report, { verifiedName: null });
    expect(issue.title).toBe("[Crash] Game @​crashes");
    expect(issue.labels).toEqual(["from-game", "crash"]);
    expect(issue.body).toContain("### What happened\n\n> Boom\n> ```\n> unclosed");
    expect(issue.body).toContain("### Steps to reproduce\n\n> 1. a");
    expect(issue.body).not.toContain("What was expected");
    expect(issue.body).toContain("by a player.");
  });

  it("adds no label for a category without one", () => {
    expect(buildIssue(project, { ...report, category: "other" }, { verifiedName: null }).labels)
      .toEqual(["from-game"]);
  });

  it("shows game data, folds lists and says who sent it", () => {
    const issue = buildIssue(project, {
      ...report, game: { version: "1.0", os: "a|b <x>" }, mods: ["forge 47"], log: ["line `x`"], player: "Steve",
    }, { verifiedName: "steve" });
    expect(issue.body).toContain("| Version | 1.0 |");
    expect(issue.body).toContain("| OS | a\\|b &lt;x&gt; |");
    expect(issue.body).toContain("<details><summary>Mods (1)</summary>");
    expect(issue.body).toContain("<details><summary>Log (last 1 lines)</summary>\n\n```text\nline `x`\n```");
    expect(issue.body).toContain("Sent from Test Mod 1.0's in-game bug report by player `Steve` (verified");
  });

  it("says when a given name isn't the verified account", () => {
    const issue = buildIssue(project, { ...report, player: "Notch" }, { verifiedName: "Steve" });
    expect(issue.body).toContain("not verified");
  });

  it("trims the log, oldest first, until the body fits", () => {
    const log = Array.from({ length: 1000 }, (_, i) => `${i} ${"x".repeat(200)}`);
    const issue = buildIssue(project, { ...report, log }, { verifiedName: null });
    expect(issue.body.length).toBeLessThanOrEqual(MAX_BODY);
    expect(issue.body).toContain(`999 ${"x".repeat(200)}`);
    expect(issue.body).not.toContain(`\n0 ${"x".repeat(200)}`);
    expect(issue.body).toMatch(/Log \(last \d+ lines, last \d+ of 1000 shown\)/);
  });
});

describe("helpers", () => {
  it("makes fences longer than the text's backticks", () => {
    expect(fenceFor("no ticks")).toBe("```");
    expect(fenceFor("a ```` b")).toBe("`````");
  });

  it("neutralizes mentions but not e-mail-like text inside words", () => {
    expect(neutralize("@team hi")).toBe("@​team hi");
    expect(neutralize("a @ b")).toBe("a @ b");
  });
});
