// The check for a newer release: one question to npm's registry a day, kept in
// the data folder, off with VINE_NO_UPDATE_CHECK, and never a failure when the
// registry can't be reached. No test here touches the network.

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { runDoctor } from "../src/cli/doctor.js";
import { fetchLatestBundle, knownLatest, latestRelease, updateNotice } from "../src/core/update.js";
import { tempDir } from "./helpers.js";

const HOUR = 3600_000;
const asked = (answer: string | undefined) => {
  const f = Object.assign(async () => (f.calls++, answer), { calls: 0 });
  return f;
};

describe("the check for a newer release", () => {
  it("asks the registry once a day and keeps the answer", async () => {
    const dataDir = tempDir();
    const registry = asked("1.3.0");
    const at = (hours: number) => ({ dataDir, current: "1.2.0", env: {}, now: 1_000_000 + hours * HOUR, fetchLatest: registry });
    expect(await latestRelease(at(0))).toBe("1.3.0");
    expect(await latestRelease(at(23))).toBe("1.3.0");
    expect(registry.calls).toBe(1);
    expect(await latestRelease(at(25))).toBe("1.3.0");
    expect(registry.calls).toBe(2);
    // vine doctor asks afresh.
    expect(await latestRelease({ ...at(26), fresh: true })).toBe("1.3.0");
    expect(registry.calls).toBe(3);
  });

  it("knows from the kept answer, asking nobody, that this vine is the latest: a plugin ahead of it is only a release not out yet", async () => {
    const dataDir = tempDir();
    const now = 1_800_000_000_000;
    expect(knownLatest(dataDir, "0.5.0", now)).toBe(false);
    await latestRelease({ dataDir, current: "0.5.0", env: {}, now, fetchLatest: async () => "0.5.0" });
    expect(knownLatest(dataDir, "0.5.0", now + 1000)).toBe(true);
    expect(knownLatest(dataDir, "0.4.0", now + 1000)).toBe(false);
    expect(knownLatest(dataDir, "0.5.0", now + 25 * 3600_000)).toBe(false);
  });

  it("tells the agent about a newer release once a day, and says nothing when up to date or ahead", async () => {
    const dataDir = tempDir();
    const at = (hours: number, current = "1.2.0") => ({ dataDir, current, env: {}, now: 1_000_000 + hours * HOUR, fetchLatest: asked("1.3.0") });
    expect(await updateNotice(at(0))).toMatch(/^vine-context 1\.3\.0 is out, and this machine runs 1\.2\.0\. Update with `npm install -g vine-context`/);
    expect(await updateNotice(at(1))).toBeUndefined(); // another chat, an hour later
    expect(await updateNotice(at(30))).toMatch(/1\.3\.0 is out/);
    expect(await updateNotice(at(60, "1.3.0"))).toBeUndefined();
    expect(await updateNotice(at(90, "1.4.0"))).toBeUndefined();
  });

  it("for the installer's bundle: a GitHub release counts once it carries this platform's bundle", async () => {
    const urls: string[] = [];
    const github = (status: number, body: unknown) =>
      (async (url: string) => (urls.push(url), new Response(JSON.stringify(body), { status }))) as unknown as typeof fetch;
    const release = (...assets: string[]) => ({ tag_name: "v1.3.0", assets: assets.map((name) => ({ name })) });
    expect(await fetchLatestBundle("linux-x64", github(200, release("vine-context-linux-x64.tar.gz", "vine-context-linux-x64.tar.gz.sha256")))).toBe("1.3.0");
    expect(urls).toEqual(["https://api.github.com/repos/vine-context/vine-context/releases/latest"]);
    // Published, but the bundles aren't attached yet, or not for this platform.
    expect(await fetchLatestBundle("linux-x64", github(200, release()))).toBeUndefined();
    expect(await fetchLatestBundle("linux-x64", github(200, release("vine-context-darwin-arm64.tar.gz")))).toBeUndefined();
    // Windows' bundle is a zip.
    expect(await fetchLatestBundle("win32-x64", github(200, release("vine-context-win32-x64.zip", "vine-context-win32-x64.zip.sha256")))).toBe("1.3.0");
    expect(await fetchLatestBundle("win32-x64", github(200, release("vine-context-linux-x64.tar.gz")))).toBeUndefined();
    // Rate-limited, or an answer that isn't a release.
    expect(await fetchLatestBundle("linux-x64", github(403, { message: "rate limit" }))).toBeUndefined();
    expect(await fetchLatestBundle("linux-x64", github(200, { tag_name: "nightly", assets: [{ name: "vine-context-linux-x64.tar.gz" }] }))).toBeUndefined();
  });

  it("does nothing when turned off, and nothing when the registry can't be reached", async () => {
    const dataDir = tempDir();
    const registry = asked("9.0.0");
    expect(await updateNotice({ dataDir, current: "1.0.0", env: { VINE_NO_UPDATE_CHECK: "1" }, fetchLatest: registry })).toBeUndefined();
    expect(registry.calls).toBe(0);
    const down = asked(undefined);
    expect(await updateNotice({ dataDir, current: "1.0.0", env: {}, fetchLatest: down })).toBeUndefined();
    // Nothing was kept, so the next start asks again.
    expect(await updateNotice({ dataDir, current: "1.0.0", env: {}, fetchLatest: down })).toBeUndefined();
    expect(down.calls).toBe(2);
  });

  it("is a warning in vine doctor, never a failure", async () => {
    const version: string = JSON.parse(readFileSync(join(resolve(import.meta.dirname, ".."), "package.json"), "utf8")).version;
    const doctor = async (o: Parameters<typeof runDoctor>[0]) => {
      const r = await runDoctor({ home: tempDir(), ...o });
      return { check: r.checks.find((c) => c.name === "latest release"), failed: r.failed };
    };
    // Only this check's result matters here: the network check that runs beside it is left out by asking for it alone below.
    const only = (o: Parameters<typeof runDoctor>[0]) => doctor({ ...o, network: undefined, checks: ["latest release"] } as Parameters<typeof runDoctor>[0]);
    expect((await only({ env: {}, fetchLatest: asked("99.0.0") })).check).toMatchObject({ level: "warn", detail: expect.stringContaining("vine-context 99.0.0 is out") });
    expect((await only({ env: {}, fetchLatest: asked(version) })).check).toMatchObject({ level: "ok", detail: `${version} is the latest` });
    expect((await only({ env: {}, fetchLatest: asked("0.0.1") })).check).toMatchObject({ level: "ok", detail: expect.stringContaining("ahead of the latest on npm (0.0.1)") });
    expect((await only({ env: {}, fetchLatest: asked(undefined) })).check).toMatchObject({ level: "ok", detail: expect.stringContaining("couldn't reach") });
    expect((await only({ env: { VINE_NO_UPDATE_CHECK: "1" }, fetchLatest: asked("99.0.0") })).check).toMatchObject({ level: "ok", detail: expect.stringContaining("not checked") });
    expect((await doctor({ network: false, env: {} })).check).toBeUndefined();
  });
});
