#!/usr/bin/env node
// Does package-lock.json have the embedder packages package.json pins?
//
// A pull request that moves the embedder pin can't put the new packages in the
// lock file: npm lacks them until the release workflow publishes them. From
// that moment `npm ci` refuses the lock as out of sync, in CI and in a second
// release run, until the entries are added. The release workflow
// (.github/workflows/release.yml) runs this after it publishes, and pushes the
// changed lock file as a branch to open a pull request from.
//
//   node scripts/lock-embedder.mjs           say which pinned packages the lock lacks; changes nothing
//   node scripts/lock-embedder.mjs --write   add them to package-lock.json, once npm has every one
//
// npm can take a few minutes to serve a package it has just been given, so
// --write waits up to 10 minutes for the ones that are not there yet. It adds
// nothing while npm lacks a pinned package, and exits 1 if npm changed
// anything in the lock besides the embedder entries. In GitHub Actions it sets
// the step outputs `changed` (whether package-lock.json was written) and
// `version` (the versions added, joined by "-").

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { embedderPins } from "./release-plan.mjs";

const root = resolve(import.meta.dirname, "..");
const lockFile = join(root, "package-lock.json");

/**
 * The npm that writes the lock. It has to leave every other entry as it is:
 * npm 11 does, and npm 10 rewrites about twenty of them, which strayChanges
 * refuses.
 */
const NPM = "11.21.3";

/** How often --write looks for a package npm lacks, 30 seconds apart: 10 minutes. */
const WAITS = 21;

const key = (name) => `node_modules/${name}`;

/** The pinned packages whose entry in the lock is absent or at another version. */
export function unlocked(pins, lock) {
  return pins.filter(({ name, version }) => lock.packages?.[key(name)]?.version !== version);
}

/**
 * What to do, from the facts: `{ ok }`, `{ wait }` (each a sentence) or
 * `{ add }` (the pins to add). `onNpm` has the `name@version` npm has.
 */
export function lockPlan({ pins, lock, onNpm }) {
  const missing = unlocked(pins, lock);
  if (!missing.length) return { ok: `package-lock.json has every pinned embedder package (${[...new Set(pins.map((pin) => pin.version))].join(", ") || "none pinned"})` };
  const unpublished = missing.filter(({ name, version }) => !onNpm.includes(`${name}@${version}`));
  if (unpublished.length) return { wait: `package-lock.json lacks ${missing.length} pinned embedder package(s), and npm does not have ${unpublished.map((pin) => `${pin.name}@${pin.version}`).join(", ")} yet: nothing to add until they are published` };
  return { add: missing };
}

/** The lock entries that differ between two lock files and are not an embedder package's: what this script must not change. */
export function strayChanges(before, after) {
  const mine = (path) => /^node_modules\/vine-context-embedder-[^/]+$/.test(path);
  const paths = new Set([...Object.keys(before.packages ?? {}), ...Object.keys(after.packages ?? {})]);
  return [...paths].filter((path) => !mine(path) && !isDeepStrictEqual(before.packages?.[path], after.packages?.[path])).sort();
}

async function onNpm({ name, version }) {
  const response = await fetch(`https://registry.npmjs.org/${name}/${version}`);
  if (!response.ok && response.status !== 404) throw new Error(`npm's registry answered ${response.status} for ${name}@${version}`);
  return response.ok;
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function main() {
  const write = process.argv.includes("--write");
  const output = (changed, version = "") => {
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\nversion=${version}\n`);
  };
  const read = () => JSON.parse(readFileSync(lockFile, "utf8"));
  const pins = embedderPins(JSON.parse(readFileSync(join(root, "package.json"), "utf8")));
  const beforeText = readFileSync(lockFile, "utf8");
  const before = JSON.parse(beforeText);

  let plan;
  for (let attempt = 1; ; attempt++) {
    const published = [];
    for (const pin of unlocked(pins, before)) if (await onNpm(pin)) published.push(`${pin.name}@${pin.version}`);
    plan = lockPlan({ pins, lock: before, onNpm: published });
    if (!plan.wait || !write || attempt === WAITS) break;
    console.log(`wait  ${plan.wait}. Looking again in 30 seconds.`);
    await sleep(30_000);
  }
  // Said as a warning in a run: the job passes, and the lock may still need its entries.
  if (plan.wait && write && process.env.GITHUB_ACTIONS) console.log(`::warning title=Lock file not updated::${plan.wait}. If this run published them, update the lock file by hand (docs/RELEASING.md).`);
  if (plan.ok || plan.wait) {
    console.log(`${plan.ok ? "ok   " : "wait "} ${plan.ok ?? plan.wait}`);
    return output(false);
  }
  const names = plan.add.map((pin) => `${pin.name}@${pin.version}`).join(", ");
  if (!write) {
    console.log(`todo  package-lock.json lacks ${names}, which npm has: run \`node scripts/lock-embedder.mjs --write\``);
    return output(false);
  }

  // npm lists a version a little before every part of the registry serves it:
  // an install that leaves a package out is tried again.
  let after;
  for (let attempt = 1; ; attempt++) {
    execFileSync("npx", ["--yes", `npm@${NPM}`, "install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
    after = read();
    if (!unlocked(pins, after).length) break;
    if (attempt === 6) {
      writeFileSync(lockFile, beforeText);
      throw new Error(`npm ${NPM} left ${unlocked(pins, after).map((pin) => pin.name).join(", ")} out of package-lock.json, ${attempt} times. The lock file is as it was.`);
    }
    await sleep(20_000);
  }
  const stray = strayChanges(before, after);
  if (stray.length) {
    writeFileSync(lockFile, beforeText);
    throw new Error(`npm ${NPM} changed more than the embedder entries in package-lock.json (${stray.slice(0, 5).join(", ")}${stray.length > 5 ? ", ..." : ""}). The lock file is as it was: run \`npm install\` and look at what differs.`);
  }
  console.log(`ok    added ${names} to package-lock.json`);
  output(true, [...new Set(plan.add.map((pin) => pin.version))].join("-"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    console.log(process.env.GITHUB_ACTIONS ? `::error title=Lock file not updated::${error.message}` : `FAIL  ${error.message}`);
    process.exit(1);
  }
}
