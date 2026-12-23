#!/usr/bin/env node
// Runs a workflow run's jobs again when GitHub found no machine for them.
//
// GitHub gives up on a job that no hosted runner takes within about 15
// minutes: it cancels the job, and the whole run fails with it. Nothing was
// tested, so nothing is wrong, and the only cure is to ask again. The
// workflow .github/workflows/retry.yml runs this each time a run ends.
//
//   node scripts/retry-stalled.mjs <run id>            run the jobs again, if that is all that went wrong
//   node scripts/retry-stalled.mjs <run id> --dry-run  say what it would do; changes nothing
//
// It leaves a run alone when any job failed or was cancelled for another
// reason, and when the run no longer matters: a release whose version main has
// moved past, or a pull request that is closed or has newer commits. It needs
// `gh`, and GITHUB_REPOSITORY as owner/name. It exits 1 when it gives up on a
// release, so that somebody hears of it.

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** How many attempts a run gets, the first included. One that finds no machine takes about 15 minutes. GitHub allows 50 re-runs. */
export const ATTEMPTS = { release: 40, pull_request: 10 };

/** What GitHub writes on a job that no machine took. A job somebody cancelled in the queue does not carry it. */
const NO_MACHINE = /not acquired by Runner/i;

/**
 * What to do with a run that ended: `{ retry }`, `{ leave }` or `{ giveUp }`,
 * each a sentence. `jobs` are the latest attempt's, as
 * `{ name, conclusion, annotations }`; `current` is whether the run still matters.
 */
export function retryPlan({ kind, attempt, jobs, current }) {
  const bad = jobs.filter((job) => !["success", "skipped", "neutral"].includes(job.conclusion));
  if (!bad.length) return { leave: "every job passed or was skipped" };
  const names = (list) => list.map((job) => job.name).join(", ");
  const other = bad.filter((job) => job.conclusion !== "cancelled" || !job.annotations.some((text) => NO_MACHINE.test(text)));
  if (other.length) return { leave: `these jobs ended for another reason than a missing machine: ${names(other)}` };
  if (!current) return { leave: "something newer has taken this run's place" };
  if (attempt >= ATTEMPTS[kind]) return { giveUp: `GitHub found no machine for ${names(bad)} in ${attempt} attempts` };
  return { retry: `GitHub found no machine for ${names(bad)} (attempt ${attempt} of at most ${ATTEMPTS[kind]})` };
}

const repo = `repos/${process.env.GITHUB_REPOSITORY}`;
const gh = (...args) => execFileSync("gh", ["api", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 1 << 26 });
const get = (path) => JSON.parse(gh(`${repo}/${path}`));

/** "release", "pull_request", or undefined for a run this script never repeats. */
export function runKind({ name, event, head_branch }) {
  if (name === "release") return head_branch === "main" ? "release" : undefined;
  // A merge queue run is no use later: the queue has dropped the pull request.
  return event === "pull_request" ? "pull_request" : undefined;
}

function isCurrent(kind, run) {
  if (kind === "release") {
    const version = (ref) => JSON.parse(Buffer.from(get(`contents/package.json?ref=${ref}`).content, "base64").toString("utf8")).version;
    return version(run.head_sha) === version("main");
  }
  // The head repository is gone when a fork was deleted.
  if (!run.head_repository) return false;
  const head = encodeURIComponent(`${run.head_repository.owner.login}:${run.head_branch}`);
  return get(`pulls?state=open&head=${head}`).some((pull) => pull.head.sha === run.head_sha);
}

function main() {
  const id = process.argv[2];
  if (!/^\d+$/.test(id ?? "")) throw new Error("usage: node scripts/retry-stalled.mjs <run id> [--dry-run]");
  const dryRun = process.argv.includes("--dry-run");
  const say = (text) => {
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  };

  const run = get(`actions/runs/${id}`);
  const what = `${run.name} run ${run.html_url}`;
  const kind = runKind(run);
  if (!kind) return say(`Left alone: ${what} is neither a release nor a pull request's.`);
  if (run.status !== "completed") return say(`Left alone: ${what} is running again already.`);

  const jobs = get(`actions/runs/${id}/jobs?filter=latest&per_page=100`).jobs.map((job) => ({
    name: job.name,
    conclusion: job.conclusion,
    annotations: job.conclusion === "cancelled" ? get(`check-runs/${job.id}/annotations`).map((note) => note.message ?? "") : [],
  }));
  const plan = retryPlan({ kind, attempt: run.run_attempt, jobs, current: isCurrent(kind, run) });
  if (plan.leave) return say(`Left alone: ${what}: ${plan.leave}.`);
  if (plan.giveUp) {
    say(`Gave up: ${what}: ${plan.giveUp}.`);
    if (kind === "release") {
      console.log(`::error title=Release stuck::${plan.giveUp}. Re-run the failed jobs by hand: ${run.html_url}`);
      process.exitCode = 1;
    }
    return;
  }
  if (!dryRun) gh("--silent", "-X", "POST", `${repo}/actions/runs/${id}/rerun-failed-jobs`);
  say(`${dryRun ? "Would run again" : "Running again"}: ${what}: ${plan.retry}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
