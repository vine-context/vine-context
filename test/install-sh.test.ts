import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = resolve(import.meta.dirname, "..", "scripts", "install.sh");

// scripts/install.sh, run against small stand-ins for the bundle.
describe.skipIf(process.platform === "win32")("the installer (install.sh)", () => {
  let work: string;
  let data: string;
  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), "vine-install-"));
    data = join(work, "home", ".local", "share", "vine-context");
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  /** A bundle whose vine prints its version; `without` leaves one entry out. */
  function bundle(version: string, without?: string): string {
    const src = join(work, `bundle-${version}`);
    const top = join(src, "vine-context");
    for (const dir of ["app", "bin", "runtime"]) if (dir !== without) mkdirSync(join(top, dir), { recursive: true });
    writeFileSync(join(top, "VERSION"), `${version}\n`);
    writeFileSync(join(top, "bin", "vine"), `#!/bin/sh\necho ${version}\n`, { mode: 0o755 });
    if (without !== "app") writeFileSync(join(top, "app", `only-in-${version}`), "");
    const archive = join(work, `${version}.tar.gz`);
    execFileSync("tar", ["-czf", archive, "-C", src, "vine-context"]);
    return archive;
  }

  function install(archive: string) {
    const r = spawnSync("sh", [SCRIPT], {
      encoding: "utf8",
      env: { HOME: join(work, "home"), PATH: process.env.PATH, TMPDIR: work, VINE_BUNDLE: archive, VINE_NO_SETUP: "1" },
    });
    return { status: r.status, out: r.stdout + r.stderr };
  }

  /** What vine writes beside the bundle: an identity and a context. */
  function writeData() {
    mkdirSync(join(data, "graphs", "team-dinner"), { recursive: true });
    writeFileSync(join(data, "graphs", "team-dinner", "manifest.json"), "the graph");
    writeFileSync(join(data, "identity.json"), "the key");
  }
  function expectData() {
    expect(readFileSync(join(data, "graphs", "team-dinner", "manifest.json"), "utf8")).toBe("the graph");
    expect(readFileSync(join(data, "identity.json"), "utf8")).toBe("the key");
  }
  const installed = () => execFileSync(join(work, "home", ".local", "bin", "vine"), { encoding: "utf8" }).trim();

  it("updates the bundle, and keeps the contexts and identity beside it", () => {
    expect(install(bundle("1.0.0")).status).toBe(0);
    writeData();
    const r = install(bundle("1.1.0"));
    expect(r.status, r.out).toBe(0);
    expect(installed()).toBe("1.1.0");
    expect(readdirSync(join(data, "app"))).toEqual(["only-in-1.1.0"]);
    expectData();
    expect(readdirSync(join(data, "..")), "nothing is left behind").toEqual(["vine-context"]);
  });

  it("says how to put vine on the PATH, in this shell's own words, and leaves the profile alone when it can't ask", () => {
    const archive = bundle("1.0.0");
    const run = (shell: string) =>
      spawnSync("sh", [SCRIPT], { encoding: "utf8", env: { HOME: join(work, "home"), PATH: process.env.PATH, TMPDIR: work, VINE_BUNDLE: archive, VINE_NO_SETUP: "1", SHELL: shell } }).stdout;
    const zsh = run("/bin/zsh");
    expect(zsh).toContain("(~/.zshrc)");
    expect(zsh).toContain(`  export PATH="${join(work, "home", ".local", "bin")}:$PATH"`);
    expect(existsSync(join(work, "home", ".zshrc"))).toBe(false);
    expect(run("/usr/bin/fish")).toMatch(/config\.fish.*\n\n {2}fish_add_path "/s);
    // Only whole lines where nobody is watching: no colour, no cursor moves.
    expect(zsh).not.toMatch(/[\x1b\r]/);
    // The line is already there: a new terminal is all that's missing.
    writeFileSync(join(work, "home", ".zshrc"), `export PATH="${join(work, "home", ".local", "bin")}:$PATH"\n`);
    expect(run("/bin/zsh")).toContain("Open a new terminal, so it finds vine.");
  });

  it("installs beside the data of a vine that npm installed", () => {
    writeData();
    const r = install(bundle("1.0.0"));
    expect(r.status, r.out).toBe(0);
    expect(installed()).toBe("1.0.0");
    expectData();
  });

  it("puts the earlier bundle back when the new one can't go in", () => {
    install(bundle("1.0.0"));
    writeData();
    const r = install(bundle("1.1.0", "runtime"));
    expect(r.status).toBe(1);
    expect(r.out).toContain("The earlier one is back in place");
    expect(installed()).toBe("1.0.0");
    expect(readFileSync(join(data, "VERSION"), "utf8")).toBe("1.0.0\n");
    expect(readdirSync(join(data, "app"))).toEqual(["only-in-1.0.0"]);
    expect(existsSync(join(data, "runtime"))).toBe(true);
    expectData();
  });

  it("leaves a folder alone that has an app of its own and no bundle", () => {
    mkdirSync(join(data, "app"), { recursive: true });
    const r = install(bundle("1.0.0"));
    expect(r.status).toBe(1);
    expect(r.out).toContain("isn't part of a vine bundle");
    expect(readdirSync(data)).toEqual(["app"]);
  });
});
