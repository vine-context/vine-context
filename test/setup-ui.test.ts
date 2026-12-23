// How `vine setup` is drawn: which terminals get the live screens, and what
// the plain ones read like, line by line.

import { describe, expect, it } from "vitest";
import { Cancelled } from "../src/cli/prompt.js";
import { drawsSymbols, isLive, plainUi, wrap } from "../src/cli/ui.js";

const tty = { isTTY: true };

describe("choosing how to draw", () => {
  it("live only where a line can be redrawn, symbols drawn, and someone is watching", () => {
    const live = (env: NodeJS.ProcessEnv, o: Partial<Parameters<typeof isLive>[0]> = {}) => isLive({ out: tty, input: tty, env, platform: "linux", ...o });
    expect(live({ TERM: "xterm-256color", LANG: "en_GB.UTF-8" })).toBe(true);
    expect(live({ TERM: "xterm-256color", NO_COLOR: "1" })).toBe(true);
    expect(live({ TERM: "xterm-256color" }, { out: {} })).toBe(false);
    expect(live({ TERM: "xterm-256color" }, { input: {} })).toBe(false);
    for (const env of [{ TERM: "dumb" }, { CI: "1" }, { CI: "true" }, { ACCESSIBLE: "1" }, { TERM: "linux" }, { LC_ALL: "C" }] as NodeJS.ProcessEnv[]) expect(live({ TERM: "xterm", ...env })).toBe(false);
    expect(live({ TERM: "xterm", CI: "false" })).toBe(true);
  });

  it("knows the Windows terminals that draw symbols", () => {
    expect(drawsSymbols({ WT_SESSION: "x" }, "win32")).toBe(true);
    expect(drawsSymbols({ TERM_PROGRAM: "vscode" }, "win32")).toBe(true);
    expect(drawsSymbols({}, "win32")).toBe(false);
  });
});

describe("wrapping", () => {
  it("breaks at spaces, and leaves long words and things to type whole", () => {
    expect(wrap("one two three", 8)).toEqual(["one two", "three"]);
    expect(wrap("see https://example.org/a/long/one now", 12)).toEqual(["see", "https://example.org/a/long/one", "now"]);
    expect(wrap("  npm install -g vine-context", 10)).toEqual(["  npm install -g vine-context"]);
  });
});

describe("plain", () => {
  it("only ever adds lines, each starting with a word, with no control codes", async () => {
    const out: string[] = [];
    const ui = plainUi((l) => out.push(l), { width: 40 });
    ui.intro("Vine Context", "1.2.3");
    await ui.working("Installing", async () => undefined, ["npm install"]);
    ui.line("ok", "vine 1.2.3 installed");
    ui.line("warn", "This network may block direct connections.\nSet one up.");
    ui.line("failed", "No");
    ui.outro("Vine is ready.");
    ui.next(["Say:", "", "  start a context"]);
    expect(out.join("\n")).toBe(
      [
        "Vine Context 1.2.3\n",
        "...   Installing",
        "      $ npm install",
        "ok    vine 1.2.3 installed",
        "note  This network may block direct",
        "      connections.",
        "      Set one up.",
        "FAIL  No",
        "\nVine is ready.",
        "",
        "Say:",
        "",
        "  start a context",
      ].join("\n"),
    );
    expect(out.join("")).not.toMatch(/[^\x20-\x7e\n]/);
  });

  it("Ctrl-C during a wait aborts the work and stops", async () => {
    const ui = plainUi(() => undefined);
    let aborted = false;
    const waiting = ui.working("Waiting", (signal) => new Promise(() => signal.addEventListener("abort", () => (aborted = true))));
    process.emit("SIGINT");
    await expect(waiting).rejects.toBeInstanceOf(Cancelled);
    expect(aborted).toBe(true);
  });
});
