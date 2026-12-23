// Vine's version is written in several files, and agents decide whether an
// installed plugin needs updating by the plugin's copy. They must all agree:
// `npm version` keeps them so (scripts/sync-versions.mjs), and this catches a
// copy edited by hand or a new one nobody added to that script.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";
import { runDoctor } from "../src/cli/doctor.js";
import { compareVersions, installedPlugins, versionMismatch } from "../src/core/versions.js";
import { LocalHost } from "../src/host/client.js";
import { socketPath } from "../src/host/state.js";

const root = resolve(import.meta.dirname, "..");
const json = (file: string) => JSON.parse(readFileSync(join(root, file), "utf8"));
const version: string = json("package.json").version;

describe("vine's version", () => {
  it("is the same in every file that carries it", () => {
    const lock = json("package-lock.json");
    expect({
      "package-lock.json": lock.version,
      "package-lock.json (root package)": lock.packages[""].version,
      "plugin/.claude-plugin/plugin.json": json("plugin/.claude-plugin/plugin.json").version,
      "plugin/.codex-plugin/plugin.json": json("plugin/.codex-plugin/plugin.json").version,
      "plugin/.mcp.json (VINE_PLUGIN_VERSION)": json("plugin/.mcp.json").mcpServers["vine-context"].env.VINE_PLUGIN_VERSION,
    }).toEqual({
      "package-lock.json": version,
      "package-lock.json (root package)": version,
      "plugin/.claude-plugin/plugin.json": version,
      "plugin/.codex-plugin/plugin.json": version,
      "plugin/.mcp.json (VINE_PLUGIN_VERSION)": version,
    });
  });

  it("pins every platform's embedder package to one version (their own, moved only when the embedder is published)", () => {
    const pins = Object.entries(json("package.json").optionalDependencies as Record<string, string>).filter(([name]) => name.startsWith("vine-context-embedder-"));
    expect(pins.length).toBeGreaterThanOrEqual(5);
    expect(new Set(pins.map(([, v]) => v)).size).toBe(1);
    expect(json("package-lock.json").packages[""].optionalDependencies).toEqual(json("package.json").optionalDependencies);
  });

  it("stamps a packed embedder with its pinned version, not vine's", async () => {
    const { embedderVersion } = (await import("../scripts/embedder-version.mjs" as string)) as { embedderVersion(key?: string): string };
    const pins = json("package.json").optionalDependencies as Record<string, string>;
    expect(embedderVersion("darwin-arm64")).toBe(pins["vine-context-embedder-darwin-arm64"]);
    expect(() => embedderVersion("plan9-mips")).toThrow(/pins no exact version/);
    for (const script of ["scripts/pack-embedder.mjs", "scripts/pack-check.mjs"]) {
      const text = readFileSync(join(root, script), "utf8");
      expect(text).toContain("embedderVersion(");
      expect(text).not.toMatch(/const \{[^}]*\bversion\b[^}]*\} = JSON\.parse/);
    }
    expect(readFileSync(join(root, ".github/workflows/embedder.yml"), "utf8")).toContain("node scripts/embedder-version.mjs");
  });

  it("is bumped everywhere by the version script npm runs", () => {
    expect(json("package.json").scripts.version).toContain("scripts/sync-versions.mjs");
    const script = readFileSync(join(root, "scripts/sync-versions.mjs"), "utf8");
    for (const file of ["plugin/.claude-plugin/plugin.json", "plugin/.codex-plugin/plugin.json", "plugin/.mcp.json", "server.json"]) {
      expect(script).toContain(`"${file}"`);
      expect(json("package.json").scripts.version).toContain(file);
    }
  });
});

// A pull request does not bump the version: it adds a notes file under
// changes/, and the bump gathers the notes into the changelog. Each test
// builds a small repository in a temporary folder: a release tagged v1.0.0 on
// main, origin/main at that commit, and a branch off it.
describe("notes files", async () => {
  interface Note {
    file: string;
    bump: string;
    body: string;
  }
  interface Facts {
    tag?: string;
    version: string;
    changed: string[];
    notes: string[];
    branch?: { changed: string[]; added: string[]; bumped: boolean };
  }
  const { parseNote, readNotes, highestBump } = (await import("../scripts/changes.mjs" as string)) as {
    parseNote(text: string): { bump: string; body: string };
    readNotes(root: string): Note[];
    highestBump(notes: { bump: string }[]): string | undefined;
  };
  const { changesCheck, changesFacts } = (await import("../scripts/changes-check.mjs" as string)) as {
    changesCheck(facts: Facts): { ok?: string; fail?: string };
    changesFacts(root: string, base?: string): Facts;
  };
  const { gatherChanges } = (await import("../scripts/gather-changes.mjs" as string)) as {
    gatherChanges(options: { root: string; version: string; date?: string }): string[];
  };

  const CHANGELOG = "# Changelog\n\n## 1.0.0 (2026-01-01)\n\n### The first release\n\nIt works.\n";
  function repo() {
    const dir = mkdtempSync(join(tmpdir(), "vine-changes-"));
    const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const write = (file: string, text: string) => {
      mkdirSync(join(dir, file, ".."), { recursive: true });
      writeFileSync(join(dir, file), text);
    };
    const commit = (message: string) => {
      git("add", "-A");
      git("-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "-m", message);
    };
    const setVersion = (version: string) => write("package.json", `${JSON.stringify({ name: "x", version })}\n`);
    git("init", "-b", "main");
    setVersion("1.0.0");
    write("CHANGELOG.md", CHANGELOG);
    write("changes/README.md", "# Notes files\n");
    write("src/a.ts", "export const a = 1;\n");
    commit("First");
    git("-c", "tag.gpgsign=false", "tag", "v1.0.0");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("checkout", "-b", "feature");
    const check = () => {
      try {
        return changesCheck(changesFacts(dir, "origin/main"));
      } catch (error) {
        return { fail: (error as Error).message };
      }
    };
    return { dir, git, write, commit, setVersion, check };
  }

  it("default to a patch, and may ask for more in their front matter", () => {
    expect(parseNote("### A fix\n\nIt is fixed.\n")).toEqual({ bump: "patch", body: "### A fix\n\nIt is fixed." });
    expect(parseNote("---\nbump: minor\n---\n### A feature\n\nNew.\n")).toEqual({ bump: "minor", body: "### A feature\n\nNew." });
    expect(parseNote("---\r\nbump: major\r\n---\r\n\r\n### A break\r\n")).toEqual({ bump: "major", body: "### A break" });
    expect(parseNote("---\n---\n### No bump named\n").bump).toBe("patch");
    expect(() => parseNote("---\nbump: huge\n---\n### A change\n")).toThrow(/bump is "huge": use patch, minor or major/);
    expect(() => parseNote("---\nbump: minor\n### Never closed\n")).toThrow(/no closing ---/);
    expect(() => parseNote("Just some text.\n")).toThrow(/### Heading/);
  });

  it("pass the check when the branch changes shipped code and adds one", () => {
    const { write, commit, check } = repo();
    write("src/a.ts", "export const a = 2;\n");
    write("changes/a-is-two.md", "### a is two\n\nIt was one.\n");
    // Not committed yet: the working tree is what is checked.
    expect(check().ok).toMatch(/1 shipped file\(s\) changed on this branch, and it adds changes\/a-is-two\.md/);
    commit("a is two");
    expect(check().ok).toBeTruthy();
  });

  it("fail the check when the branch changes shipped code and adds none, and say what to add", () => {
    const { git, write, commit, check } = repo();
    write("src/a.ts", "export const a = 2;\n");
    commit("a is two");
    const { fail } = check();
    expect(fail).toMatch(/1 shipped file\(s\) changed on this branch \(src\/a\.ts\), but it adds no notes file/);
    expect(fail).toContain("Add changes/<name>.md");
    expect(fail).toContain("Leave the version alone");

    // Someone else's notes file, already on main, does not count.
    git("checkout", "main");
    write("src/b.ts", "export const b = 1;\n");
    write("changes/b.md", "### b\n");
    commit("b");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("checkout", "feature");
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "merge", "main", "-m", "Merge main");
    expect(check().fail).toMatch(/adds no notes file/);
    write("changes/a-is-two.md", "### a is two\n");
    expect(check().ok).toBeTruthy();
  });

  it("are not asked of a branch that leaves shipped code alone: the web client, docs, scripts", () => {
    const { write, commit, check } = repo();
    write("apps/web/index.html", "<p>hello</p>\n");
    write("docs/GUIDE.md", "# Guide\n");
    write("scripts/x.mjs", "\n");
    commit("Nothing shipped");
    expect(check().ok).toMatch(/nothing shipped has changed since v1\.0\.0/);
  });

  it("are not asked of the release: the branch that bumps the version", () => {
    const { write, commit, setVersion, check } = repo();
    write("plugin/.mcp.json", "{}\n");
    setVersion("1.0.1");
    commit("Release 1.0.1");
    expect(check().ok).toMatch(/bumps the version to 1\.0\.1: it is the release/);
    // A bump that left notes behind was made without the gather step.
    write("changes/left.md", "### Left behind\n");
    expect(check().fail).toMatch(/version moved to 1\.0\.1, but changes\/ still holds 1 notes file\(s\) \(changes\/left\.md\).*npm run release:bump/);
  });

  it("fail the check when one asks for a bump that isn't patch, minor or major", () => {
    const { write, check } = repo();
    write("src/a.ts", "export const a = 2;\n");
    write("changes/a-is-two.md", "---\nbump: big\n---\n### a is two\n");
    expect(check().fail).toMatch(/changes\/a-is-two\.md: its bump is "big": use patch, minor or major/);
  });

  it("are what main is checked by: shipped code changed since the tag needs a note or a moved version", () => {
    const { git, write, commit, setVersion, check } = repo();
    git("checkout", "main");
    write("src/a.ts", "export const a = 2;\n");
    commit("a is two");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    expect(check().fail).toMatch(/1 shipped file\(s\) changed since v1\.0\.0 \(src\/a\.ts\), the version is still 1\.0\.0 and changes\/ holds no notes file/);
    write("changes/a-is-two.md", "### a is two\n");
    expect(check().ok).toMatch(/1 notes file\(s\) wait for the next release/);
    commit("The note");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    setVersion("1.0.1");
    gatherChanges({ root: git("rev-parse", "--show-toplevel"), version: "1.0.1" });
    commit("Release 1.0.1");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    expect(check().ok).toMatch(/the version moved to 1\.0\.1/);
  });

  it("decide the check from the facts alone", () => {
    const base = { tag: "v1.0.0", version: "1.0.0", changed: [], notes: [] };
    expect(changesCheck(base).ok).toBeTruthy();
    expect(changesCheck({ ...base, tag: undefined }).ok).toBeTruthy();
    expect(changesCheck({ ...base, tag: undefined, branch: { changed: ["src/a.ts"], added: [], bumped: false } }).fail).toBeTruthy();
    expect(changesCheck({ ...base, changed: ["src/a.ts"], notes: ["changes/other.md"], branch: { changed: ["src/a.ts"], added: [], bumped: false } }).fail).toBeTruthy();
    expect(changesCheck({ ...base, changed: ["src/a.ts"], notes: ["changes/a.md"], branch: { changed: ["src/a.ts"], added: ["changes/a.md"], bumped: false } }).ok).toBeTruthy();
  });

  it("are gathered into one dated changelog section, in file-name order, and deleted", () => {
    const { dir, write } = repo();
    write("changes/b-second.md", "---\nbump: minor\n---\n### Second\n\nThe second change.\n");
    write("changes/a-first.md", "### First\n\nThe first change.\n\n- With a list.\n");
    expect(gatherChanges({ root: dir, version: "1.1.0", date: "2026-02-03" })).toEqual(["changes/a-first.md", "changes/b-second.md"]);
    expect(readFileSync(join(dir, "CHANGELOG.md"), "utf8")).toBe(
      "# Changelog\n\n## 1.1.0 (2026-02-03)\n\n### First\n\nThe first change.\n\n- With a list.\n\n### Second\n\nThe second change.\n\n## 1.0.0 (2026-01-01)\n\n### The first release\n\nIt works.\n",
    );
    expect(readdirSync(join(dir, "changes"))).toEqual(["README.md"]);

    // With no notes it changes nothing, so a section written by hand still works.
    expect(gatherChanges({ root: dir, version: "1.1.1", date: "2026-02-04" })).toEqual([]);
    expect(readFileSync(join(dir, "CHANGELOG.md"), "utf8")).not.toContain("1.1.1");
    // Notes and a hand-written section for the same version: one of them has to go.
    write("changes/c.md", "### Third\n");
    expect(() => gatherChanges({ root: dir, version: "1.1.0" })).toThrow(/already has a section for 1\.1\.0/);
    expect(existsSync(join(dir, "changes", "c.md"))).toBe(true);
  });

  it("are gathered with today's date by the version script npm runs", () => {
    const scripts = json("package.json").scripts;
    expect(scripts.version).toMatch(/scripts\/sync-versions\.mjs.*&& node scripts\/gather-changes\.mjs/);
    expect(scripts["versions:check"]).toContain("scripts/changes-check.mjs --strict");
    const { dir, write } = repo();
    write("changes/a.md", "### A change\n");
    gatherChanges({ root: dir, version: "1.0.1" });
    expect(readFileSync(join(dir, "CHANGELOG.md"), "utf8")).toMatch(/^# Changelog\n\n## 1\.0\.1 \(\d{4}-\d{2}-\d{2}\)\n\n### A change\n\n## 1\.0\.0 /);
  });

  it("set the bump: the largest any of them asks for", () => {
    const { dir, write } = repo();
    expect(highestBump(readNotes(dir))).toBeUndefined();
    write("changes/a.md", "### A fix\n");
    expect(highestBump(readNotes(dir))).toBe("patch");
    write("changes/b.md", "---\nbump: minor\n---\n### A feature\n");
    write("changes/c.md", "### Another fix\n");
    expect(highestBump(readNotes(dir))).toBe("minor");
    write("changes/d.md", "---\nbump: major\n---\n### A break\n");
    expect(highestBump(readNotes(dir))).toBe("major");
    expect(highestBump([{ bump: "minor" }, { bump: "patch" }])).toBe("minor");
  });

  it("have no leftovers in this repository's changes/ that can't be read", () => {
    expect(() => readNotes(root)).not.toThrow();
    expect(existsSync(join(root, "changes", "README.md"))).toBe(true);
  });
});

describe("a plugin and a vine command of different versions", () => {
  it("orders versions by their numbers", () => {
    expect(compareVersions("0.1.10", "0.1.9")).toBeGreaterThan(0);
    expect(compareVersions("0.2.0", "0.10.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("1.0", "1.0.1")).toBeLessThan(0);
  });

  it("says which side to update, and nothing when they match or the plugin's version isn't known", () => {
    expect(versionMismatch("0.2.0", "0.2.0")).toBeUndefined();
    expect(versionMismatch(undefined, "0.2.0")).toBeUndefined();
    expect(versionMismatch("0.3.0", "0.2.0")).toMatch(/plugin is 0\.3\.0.*vine command it runs is 0\.2\.0, which is older.*npm install -g vine-context/);
    expect(versionMismatch("0.1.0", "0.2.0")).toMatch(/which is newer\. Update the plugin.*claude plugin update.*codex plugin/);
  });

  it("finds the plugins each agent has installed, and doctor warns when one differs from vine", async () => {
    const home = mkdtempSync(join(tmpdir(), "vine-home-"));
    expect(installedPlugins({}, home)).toEqual([]);
    const none = await runDoctor({ network: false, env: {}, home });
    expect(none.checks.find((c) => c.name === "agent plugin")).toMatchObject({ level: "ok", detail: expect.stringContaining("none found") });

    mkdirSync(join(home, ".claude", "plugins"), { recursive: true });
    const claude = (v: string) =>
      writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "vine-context@vine-context": [{ scope: "user", version: v }], "other@x": [{ version: "9.9.9" }] } }));
    claude(version);
    const codex = join(home, ".codex", "plugins", "cache", "vine-context", "vine-context");
    for (const v of ["0.0.9", "0.0.10"]) {
      mkdirSync(join(codex, v, ".codex-plugin"), { recursive: true });
      writeFileSync(join(codex, v, ".codex-plugin", "plugin.json"), "{}");
    }
    expect(installedPlugins({}, home)).toEqual([
      { agent: "Claude Code", version },
      { agent: "Codex", version: "0.0.10" },
    ]);
    const stale = (await runDoctor({ network: false, env: {}, home })).checks.find((c) => c.name === "agent plugin")!;
    expect(stale.level).toBe("warn");
    expect(stale.detail).toMatch(/Codex's vine-context plugin is 0\.0\.10/);
    expect(stale.detail).not.toMatch(/Claude Code's/);

    // A plugin newer than vine is worth a warning only if vine has something to update to.
    claude("99.0.0");
    rmSync(join(home, ".codex"), { recursive: true });
    const ahead = async (latest: string) => (await runDoctor({ checks: ["agent plugin"], env: {}, home, fetchLatest: async () => latest })).checks[0]!;
    expect(await ahead(version)).toMatchObject({ level: "ok", detail: expect.stringContaining("isn't out yet") });
    expect(await ahead("99.0.0")).toMatchObject({ level: "warn", detail: expect.stringContaining("Update vine") });
    claude(version);

    // Both the same as vine: fine.
    mkdirSync(join(codex, version, ".codex-plugin"), { recursive: true });
    writeFileSync(join(codex, version, ".codex-plugin", "plugin.json"), "{}");
    const same = (await runDoctor({ network: false, env: {}, home })).checks.find((c) => c.name === "agent plugin")!;
    expect(same).toMatchObject({ level: "ok", detail: `Claude Code ${version}, Codex ${version}: the same version as vine` });
  });

  it("is told to the agent once, on its first tool result, when the plugin that started vine mcp is another version", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "vine-test-"));
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["--import", "tsx", "src/cli/index.ts", "mcp", "--graph", "versions"],
        env: { ...process.env, VINE_DATA_DIR: dataDir, VINE_USER: "v-user", VINE_PLUGIN_VERSION: "99.0.0" } as Record<string, string>,
        stderr: "ignore",
      }),
    );
    try {
      const said = async () => ((await client.callTool({ name: "context_info", arguments: {} })).content as { text: string }[]).map((c) => c.text).join("\n");
      expect(await said()).toMatch(new RegExp(`News: The agent's vine-context plugin is 99\\.0\\.0, but the vine command it runs is ${version.replace(/\./g, "\\.")}, which is older\\. Update vine: \`npm install -g vine-context\``));
      expect(await said()).not.toMatch(/plugin is 99/);
    } finally {
      await client.close();
      const host = await LocalHost.connect(socketPath(dataDir, "versions"));
      await host.request("shutdown");
      host.close();
    }
  });
});
