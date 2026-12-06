import { describe, expect, it } from "vitest";
import { parseReport, ReportError } from "../src/report";

const CATEGORIES = ["crash", "bug", "other"];
const base = { format: 1, category: "bug", title: "Robot stuck", happened: "It stopped moving." };

describe("parseReport", () => {
  it("takes a minimal report and trims text", () => {
    expect(parseReport({ ...base, title: "  Robot stuck  ", expected: "  " }, CATEGORIES)).toEqual({
      category: "bug", title: "Robot stuck", happened: "It stopped moving.",
    });
  });

  it("takes game data with mods, logs and the player", () => {
    const report = parseReport({
      ...base, game: { minecraft: "1.20.1", mods: ["forge 47"] }, log: ["a"], crash: ["b"], player: "Steve_1",
    }, CATEGORIES);
    expect(report.game).toEqual({ minecraft: "1.20.1" });
    expect(report.mods).toEqual(["forge 47"]);
    expect(report.log).toEqual(["a"]);
    expect(report.crash).toEqual(["b"]);
    expect(report.player).toBe("Steve_1");
  });

  it.each([
    [[], "JSON object"],
    [{ ...base, format: 2 }, "format"],
    [{ ...base, category: "balance" }, "Unknown category"],
    [{ ...base, title: "ab" }, "title"],
    [{ ...base, happened: 5 }, "happened"],
    [{ ...base, game: { os: 5 } }, "game.os"],
    [{ ...base, log: "line" }, "log"],
    [{ ...base, log: ["x".repeat(1001)] }, "log"],
    [{ ...base, player: "not a name!" }, "player"],
  ])("refuses %j", (json, message) => {
    expect(() => parseReport(json, CATEGORIES)).toThrow(ReportError);
    expect(() => parseReport(json, CATEGORIES)).toThrow(message);
  });
});
