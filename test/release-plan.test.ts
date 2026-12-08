// The release workflow publishes to npm and tags main, neither of which can be
// taken back cleanly. scripts/release-plan.mjs decides whether a commit may be
// released; these are the cases it must stop, and the two it lets through.

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");

interface Facts {
  version: string;
  notes: string;
  head: string;
  tagCommit?: string;
  published?: { gitHead?: string };
  latest?: string;
  pending?: string[];
}
interface Pin {
  name: string;
  version: string;
}
const { changelogSection, compareReleases, releasePlan, embedderPins, embedderPlan } = (await import("../scripts/release-plan.mjs" as string)) as {
  changelogSection(changelog: string, version: string): string;
  compareReleases(a: string, b: string): number;
  releasePlan(facts: Facts): { publish?: boolean; stop?: string };
  embedderPins(pkg: unknown): Pin[];
  embedderPlan(pins: Pin[], registry: Record<string, { versions?: string[]; latest?: string }>): { missing?: Pin[]; stop?: string };
};

const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
const facts = (over: Partial<Facts> = {}): Facts => ({ version: "1.2.3", notes: "### A change", head: HEAD, latest: "1.2.2", ...over });

describe("the release notes", () => {
  const changelog = "# Changelog\n\n## 1.2.3 (2026-01-02)\n\n### New\n\nA thing.\n\n## 1.2.2 (2026-01-01)\n\n### Old\n\nAnother.\n";

  it("are the version's changelog section, without its heading", () => {
    expect(changelogSection(changelog, "1.2.3")).toBe("### New\n\nA thing.");
    expect(changelogSection(changelog, "1.2.2")).toBe("### Old\n\nAnother.");
  });

  it("are empty for a version the changelog doesn't have, or has only as part of another", () => {
    expect(changelogSection(changelog, "1.2.4")).toBe("");
    expect(changelogSection(changelog, "1.2")).toBe("");
    expect(changelogSection(changelog, "2.3")).toBe("");
  });

  it("exist for the version package.json carries", () => {
    const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    expect(changelogSection(readFileSync(join(root, "CHANGELOG.md"), "utf8"), version)).not.toBe("");
  });
});

describe("the release plan", () => {
  it("compares versions by number, not by text", () => {
    expect(compareReleases("0.10.0", "0.9.9")).toBeGreaterThan(0);
    expect(compareReleases("1.2.3", "1.2.3")).toBe(0);
    expect(compareReleases("1.2.3", "1.3.0")).toBeLessThan(0);
  });

  it("publishes a version newer than npm's latest that has no tag", () => {
    expect(releasePlan(facts())).toEqual({ publish: true });
    expect(releasePlan(facts({ latest: undefined }))).toEqual({ publish: true });
  });

  it("only tags when npm already has the version from this commit", () => {
    expect(releasePlan(facts({ published: {}, latest: "1.2.3" }))).toEqual({ publish: false });
    expect(releasePlan(facts({ published: { gitHead: HEAD }, tagCommit: HEAD, latest: "1.2.3" }))).toEqual({ publish: false });
  });

  it("stops in every other case", () => {
    const stopped = {
      "a prerelease": facts({ version: "1.2.3-beta.1" }),
      "no changelog section": facts({ notes: "" }),
      "notes files left in changes/": facts({ pending: ["changes/a.md"] }),
      "the tag on another commit": facts({ tagCommit: OTHER }),
      "a tag npm never got": facts({ tagCommit: HEAD }),
      "the same version as npm's latest, under another number": facts({ version: "1.2.2", latest: "1.2.3" }),
      "published from another commit": facts({ published: { gitHead: OTHER }, latest: "1.2.3" }),
    };
    for (const [name, value] of Object.entries(stopped)) {
      const plan = releasePlan(value);
      expect(plan.stop, name).toBeTruthy();
      expect(plan.publish, name).toBeUndefined();
    }
  });
});

describe("a release with notes files left in changes/", () => {
  it("is stopped, with the files and the command that gathers them", () => {
    const { stop } = releasePlan(facts({ pending: ["changes/a.md", "changes/b.md"] }));
    expect(stop).toMatch(/changes\/ still holds 2 notes file\(s\) \(changes\/a\.md, changes\/b\.md\)/);
    expect(stop).toContain("npm run release:bump");
    // Even one npm already has: its notes would be incomplete.
    expect(releasePlan(facts({ published: { gitHead: HEAD }, latest: "1.2.3", pending: ["changes/a.md"] })).stop).toBeTruthy();
    expect(releasePlan(facts({ pending: [] }))).toEqual({ publish: true });
  });

  it("is what the script looks for, and README.md is not a notes file", async () => {
    expect(readFileSync(join(root, "scripts/release-plan.mjs"), "utf8")).toContain("pending: noteFiles(root).map(");
    const { noteFiles } = (await import("../scripts/changes.mjs" as string)) as { noteFiles(root: string): string[] };
    const dir = mkdtempSync(join(tmpdir(), "vine-notes-"));
    expect(noteFiles(dir)).toEqual([]);
    mkdirSync(join(dir, "changes"));
    for (const name of ["README.md", "b.md", "a.md", "notes.txt"]) writeFileSync(join(dir, "changes", name), "### A change\n");
    expect(noteFiles(dir)).toEqual(["a.md", "b.md"]);
  });
});

describe("the version workflow", () => {
  const workflow = readFileSync(join(root, ".github/workflows/version.yml"), "utf8").replace(/\r\n/g, "\n");

  it("starts when notes files reach main, or by hand, one run at a time", () => {
    expect(workflow).toMatch(/^on:\n {2}push:\n {4}branches: \[main\]\n {4}paths:\n {6}- "changes\/\*\*"\n {2}workflow_dispatch:/m);
    expect(workflow).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(workflow).toMatch(/^concurrency:\n {2}group: version\n {2}cancel-in-progress: false\n/m);
  });

  it("bumps by what the notes ask for, pushes with the deploy key and leaves the tag to the release", () => {
    expect(workflow).toContain("ssh-key: ${{ secrets.RELEASE_DEPLOY_KEY }}");
    expect(workflow).toContain('npm version "$level" -m "Release %s"');
    expect(workflow.indexOf('git tag -d "v$version"')).toBeGreaterThan(workflow.indexOf("npm version"));
    expect(workflow.indexOf("git push origin HEAD:main")).toBeGreaterThan(workflow.indexOf('git tag -d "v$version"'));
    expect(workflow).not.toMatch(/push[^\n]*--(follow-)?tags|gh release|npm publish/);
    // Each try starts from main as it is: a bump is never rebased.
    expect(workflow).toContain("git reset --hard FETCH_HEAD");
    expect(workflow).not.toContain("pull --rebase");
  });

  it("changes nothing without the deploy key, and says how to bump by hand", () => {
    expect(workflow).toContain("HAS_KEY: ${{ secrets.RELEASE_DEPLOY_KEY != '' }}");
    expect(workflow).toContain("npm run release:bump");
    expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts["release:bump"]).toBe("npm version $(node scripts/next-bump.mjs)");
  });
});

describe("the embedder packages", () => {
  const mac = "vine-context-embedder-darwin-arm64";
  const linux = "vine-context-embedder-linux-x64";
  const pins = (version: string): Pin[] => [{ name: mac, version }, { name: linux, version }];
  const has = (...versions: string[]) => ({ versions: ["0.0.0-stage", ...versions], latest: versions.at(-1) });

  it("are the five package.json pins", () => {
    const found = embedderPins(JSON.parse(readFileSync(join(root, "package.json"), "utf8")));
    expect(found.map((pin) => pin.name).sort()).toEqual(["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-x64"].map((key) => `vine-context-embedder-${key}`));
    expect(embedderPins({ optionalDependencies: { [mac]: "1.0.0", fsevents: "2.0.0" } })).toEqual([{ name: mac, version: "1.0.0" }]);
    expect(embedderPins({})).toEqual([]);
  });

  it("are left alone while npm has every pinned version", () => {
    expect(embedderPlan(pins("0.1.0"), { [mac]: has("0.1.0"), [linux]: has("0.1.0") })).toEqual({ missing: [] });
    expect(embedderPlan(pins("0.1.0"), { [mac]: has("0.1.0", "0.2.0"), [linux]: has("0.1.0", "0.2.0") })).toEqual({ missing: [] });
  });

  it("are published when the pin moved to a version npm lacks: all of them, or the ones a run cut short left", () => {
    expect(embedderPlan(pins("0.2.0"), { [mac]: has("0.1.0"), [linux]: has("0.1.0") })).toEqual({ missing: pins("0.2.0") });
    expect(embedderPlan(pins("0.2.0"), { [mac]: has("0.1.0", "0.2.0"), [linux]: has("0.1.0") })).toEqual({ missing: [{ name: linux, version: "0.2.0" }] });
    expect(embedderPlan(pins("0.1.0"), {})).toEqual({ missing: pins("0.1.0") });
  });

  it("stop the release when a pin is a range, or a missing version older than npm's latest", () => {
    expect(embedderPlan(pins("^0.1.0"), { [mac]: has("0.1.0"), [linux]: has("0.1.0") }).stop).toBeTruthy();
    expect(embedderPlan(pins("0.1.5"), { [mac]: has("0.1.0", "0.2.0"), [linux]: has("0.1.0", "0.2.0") }).stop).toBeTruthy();
  });
});

describe("the embedder pin check", async () => {
  const { embedderMoved } = (await import("../scripts/embedder-moved.mjs" as string)) as {
    embedderMoved(facts: { released: string; pins: Record<string, string>; changed: string[] }): { ok?: string; fail?: string };
  };
  const pins = (mac: string, linux = mac) => ({ "vine-context-embedder-darwin-arm64": mac, "vine-context-embedder-linux-x64": linux });

  it("passes while the embedder is as it was released", () => {
    expect(embedderMoved({ released: "0.1.0", pins: pins("0.1.0"), changed: [] }).ok).toBeTruthy();
  });

  it("passes when the embedder changed and every pin moved", () => {
    expect(embedderMoved({ released: "0.1.0", pins: pins("0.2.0"), changed: ["native/embedder/Cargo.lock"] }).ok).toBeTruthy();
  });

  it("fails when the embedder changed and a pin still has the released version", () => {
    expect(embedderMoved({ released: "0.1.0", pins: pins("0.1.0"), changed: ["native/embedder/src/lib.rs"] }).fail).toContain("native/embedder/src/lib.rs");
    expect(embedderMoved({ released: "0.1.0", pins: pins("0.2.0", "0.1.0"), changed: ["scripts/pack-embedder.mjs"] }).fail).toBeTruthy();
  });

  it("is part of the version check, and has a tag to compare with after a release", () => {
    expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts["versions:check"]).toContain("scripts/embedder-moved.mjs --strict");
    expect(readFileSync(join(root, ".github/workflows/release.yml"), "utf8")).toContain("refs/tags/embedder-v$version");
  });
});

describe("the release workflow", () => {
  // A Windows checkout may have CRLF line ends.
  const workflow = readFileSync(join(root, ".github/workflows/release.yml"), "utf8").replace(/\r\n/g, "\n");

  it("starts by hand, or when main's package.json changes, and asks the plan before it publishes", () => {
    expect(workflow).toMatch(/^on:\n {2}push:\n {4}branches: \[main\]\n {4}paths:\n {6}- package\.json\n {2}workflow_dispatch:/m);
    expect(workflow).not.toMatch(/^ {2}(pull_request|schedule|release):/m);
    // A push whose version is tagged already goes no further than the first job.
    expect(workflow).toMatch(/\n {2}check:\n {4}name: Check\n {4}needs: decide\n {4}if: needs\.decide\.outputs\.go == 'true'/);
    const publishJob = workflow.slice(workflow.indexOf("\n  publish:"));
    expect(publishJob.indexOf("node scripts/release-plan.mjs")).toBeGreaterThan(0);
    expect(publishJob.indexOf("node scripts/release-plan.mjs")).toBeLessThan(publishJob.indexOf("npm publish"));
  });

  it("shows nobody the release until the bundles, the installer and npm's version all exist", () => {
    const publishJob = workflow.slice(workflow.indexOf("\n  publish:"));
    expect(publishJob).toMatch(/needs: \[check, embedder, bundles, trust\]/);
    expect(publishJob).toContain("needs.bundles.result == 'success'");
    const draft = publishJob.indexOf("gh release create \"v$VERSION\" --draft");
    const npm = publishJob.indexOf("- name: Publish to npm");
    const live = publishJob.indexOf("gh release edit \"v$VERSION\" --draft=false --latest");
    expect(draft).toBeGreaterThan(0);
    expect(draft).toBeLessThan(npm);
    expect(npm).toBeLessThan(live);
    // Every release is made as a draft, with its files.
    expect(publishJob.match(/gh release create/g)).toHaveLength(1);
    expect(publishJob.slice(draft, npm)).toMatch(/vine-context-\*\.tar\.gz vine-context-\*\.tar\.gz\.sha256 install\.sh vine-context-\*\.zip vine-context-\*\.zip\.sha256 install\.ps1/);
    expect(publishJob.slice(0, draft)).toContain("cp scripts/install.ps1");
    // And the run ends by installing from the release, as the README's command does.
    expect(publishJob.indexOf("releases/latest/download/install.sh")).toBeGreaterThan(live);
  });

  it("checks the Windows installer once the release is public, in a job that holds nothing back", () => {
    const job = workflow.slice(workflow.indexOf("\n  installs-windows:"), workflow.indexOf("\n  lock:"));
    expect(job).toMatch(/needs: publish\n/);
    expect(job).toContain("needs.publish.outputs.released == 'true'");
    expect(job).toContain("runs-on: windows-latest");
    expect(job).toContain("releases/latest/download/install.ps1");
    // Set by the step that makes the release public, and only after it has.
    const publishJob = workflow.slice(workflow.indexOf("\n  publish:"), workflow.indexOf("\n  installs-windows:"));
    expect(publishJob).toContain("released: ${{ steps.live.outputs.released }}");
    expect(publishJob.indexOf('echo "released=true"')).toBeGreaterThan(publishJob.indexOf('gh release edit "v$VERSION" --draft=false --latest'));
    // Nothing waits on it.
    expect(workflow).not.toMatch(/needs: \[[^\]]*installs-windows/);
  });

  it("lists the release in the MCP Registry once it is public, in a job that holds nothing back", () => {
    const job = workflow.slice(workflow.indexOf("\n  registry:"));
    expect(job).toMatch(/needs: publish\n/);
    expect(job).toContain("needs.publish.outputs.released == 'true'");
    // The registry trusts the workflow through OIDC: no token is stored.
    expect(job).toContain("id-token: write");
    expect(job).toContain("mcp-publisher login github-oidc");
    expect(job).not.toMatch(/secrets\./);
    // The publisher is a pinned release, checked against its signature before it runs.
    expect(job).toMatch(/MCP_PUBLISHER_VERSION: v\d+\.\d+\.\d+\n/);
    expect(job).not.toContain("releases/latest");
    expect(job.indexOf("cosign verify-blob")).toBeLessThan(job.indexOf("tar xzf"));
    // It publishes the version just released, and nothing waits on it.
    expect(job).toContain("VERSION: ${{ needs.publish.outputs.version }}");
    expect(workflow).not.toMatch(/needs: \[[^\]]*registry/);
    expect(workflow).not.toMatch(/needs: registry/);
    // The name it lists is the one npm's package carries.
    const read = (file: string) => JSON.parse(readFileSync(join(root, file), "utf8"));
    expect(read("server.json").name).toBe(read("package.json").mcpName);
  });

  it("builds the bundles in the release run: bundle.yml only builds, for every platform the release attaches", () => {
    const bundle = readFileSync(join(root, ".github/workflows/bundle.yml"), "utf8").replace(/\r\n/g, "\n");
    expect(workflow).toMatch(/\n {2}bundles:\n {4}name: Bundle\n {4}needs: check\n {4}uses: \.\/\.github\/workflows\/bundle\.yml/);
    expect(bundle).toMatch(/^ {2}workflow_call:/m);
    // A release this workflow makes starts no other workflow, and only release.yml may write to one.
    expect(bundle).not.toMatch(/^ {2}release:/m);
    expect(bundle).not.toMatch(/contents: write|gh release/);
    const built = [...bundle.matchAll(/- \{ name: ([a-z0-9-]+),/g)].map((m) => m[1]).sort();
    const attached = (/for platform in ([a-z0-9 -]+); do/.exec(workflow)?.[1] ?? "").split(" ").sort();
    expect(attached).toEqual(built);
    // The installer's address in its own header is the one the release serves.
    expect(readFileSync(join(root, "scripts/install.sh"), "utf8")).toContain("https://github.com/vine-context/vine-context/releases/latest/download/install.sh | sh");
    expect(readFileSync(join(root, "scripts/install.ps1"), "utf8")).toContain("irm https://github.com/vine-context/vine-context/releases/latest/download/install.ps1 | iex");
  });

  it("asks npm whether it trusts the workflow for every package before it publishes, and in a dry run", () => {
    const trustJob = workflow.slice(workflow.indexOf("\n  trust:"), workflow.indexOf("\n  embedder-dry-run:"));
    expect(trustJob).toContain("environment: npm");
    expect(trustJob).toContain("id-token: write");
    // It waits for the first job only, so it also runs when the plan stops a dry run (a version already released).
    expect(trustJob).toContain("needs: decide\n");
    expect(trustJob).toContain("if: needs.decide.outputs.go == 'true' && github.ref == 'refs/heads/main'");
    // It runs in a dry run as well as a release: its condition doesn't ask which.
    expect(trustJob.split("\n").find((line) => line.startsWith("    if:"))).not.toContain("dry_run");
    expect(trustJob).toContain("/-/npm/v1/oidc/token/exchange/package/$package");
    expect(trustJob).toContain("audience=npm:registry.npmjs.org");
    // A package this run doesn't publish only warns in a release, and fails a dry run.
    expect(trustJob).toContain("DRY_RUN: ${{ inputs.dry_run }}");
    expect(trustJob.indexOf('if [ -n "$blocking" ]')).toBeGreaterThan(0);
    expect(trustJob.indexOf('if [ -n "$blocking" ]')).toBeLessThan(trustJob.indexOf('if [ "$DRY_RUN" = "true" ]'));
    expect(trustJob).toContain("::warning title=npm does not trust this workflow for a package not published now::");
    // The token npm answers with is never kept.
    expect(trustJob).toContain("-o /dev/null");
    const publishJob = workflow.slice(workflow.indexOf("\n  publish:"));
    expect(publishJob).toMatch(/needs: \[[^\]]*\btrust\b[^\]]*\]/);
    expect(publishJob).toContain("needs.trust.result == 'success'");
  });

  it("publishes the embedder packages before vine-context, and from this file", () => {
    const publishJob = workflow.slice(workflow.indexOf("\n  publish:"));
    expect(publishJob.indexOf("Publish the embedder packages")).toBeGreaterThan(0);
    expect(publishJob.indexOf("Publish the embedder packages")).toBeLessThan(publishJob.indexOf("Publish to npm"));
    // npm trusts release.yml by name: a publish from the workflow it calls would be refused.
    expect(readFileSync(join(root, ".github/workflows/embedder.yml"), "utf8")).not.toMatch(/npm publish/);
  });
});
