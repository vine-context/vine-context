// vine's terminal advice, said the browser's way. The messages are read from vine's own code,
// so a reworded one fails here instead of reaching a browser unchanged.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { updateCommand } from "../../src/core/install-kind.js";
import { unreachableAdvice } from "../../src/p2p/advice.js";
import { aboutRelay, forBrowser } from "./platform/wording.js";

const joinSource = readFileSync(new URL("../../src/p2p/join.ts", import.meta.url), "utf8");
/** Every message in join.ts that tells the person to run `vine turn set`. */
const joinMessages = [...joinSource.matchAll(/"([^"\n]*`vine turn set`[^"\n]*)"/g)].map((m) => m[1]!);

/** Every other message in join.ts that names a command, with the update command filled in as vine does. */
const otherCommands = [...joinSource.matchAll(/(["`])((?:(?!\1)[^\n])*(?:`vine doctor`|\$\{updateCommand\(\)\})(?:(?!\1)[^\n])*)\1/g)].map((m) => m[2]!.replace("${updateCommand()}", updateCommand()));

describe("forBrowser", () => {
  it("finds the join messages that name the terminal command", () => {
    expect(joinMessages.length).toBeGreaterThanOrEqual(2);
  });

  it("leaves no terminal command in a failed join's message", () => {
    for (const m of joinMessages) {
      const said = forBrowser(m);
      expect(said).not.toMatch(/`vine |npx /);
      expect(said).toMatch(/Settings, then Connection/);
      expect(aboutRelay(said)).toBe(true);
    }
  });

  it("leaves no terminal command in a join nobody answered or that needs an update", () => {
    expect(otherCommands).toHaveLength(2);
    for (const m of otherCommands) expect(forBrowser(m)).not.toMatch(/`|npm |npx |curl |irm /);
    expect(forBrowser(otherCommands.find((m) => m.includes("vine doctor"))!)).toMatch(/Settings, under Connection/);
    expect(forBrowser(otherCommands.find((m) => m.includes("newer vine"))!)).toMatch(/Reload this page/);
  });

  it("leaves no terminal command in the advice about a member who can't be reached", () => {
    for (const turn of ["none", "cloudflare", "custom"] as const) {
      const said = forBrowser(unreachableAdvice(["Sam"], { anyLinked: false, turn }));
      expect(said).not.toMatch(/`vine |npx /);
    }
  });

  it("leaves other messages as they are", () => {
    const other = "No answer. The person who invited you isn't online right now.";
    expect(forBrowser(other)).toBe(other);
    expect(aboutRelay(other)).toBe(false);
  });
});
