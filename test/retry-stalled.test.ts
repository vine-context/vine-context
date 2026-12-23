// GitHub cancels a job no hosted machine takes, and the run fails with it.
// scripts/retry-stalled.mjs runs those jobs again; these are the cases where
// it must, and the ones where a person has to look instead.

import { describe, expect, it } from "vitest";

interface Job {
  name: string;
  conclusion: string;
  annotations: string[];
}
interface Facts {
  kind: "release" | "pull_request";
  attempt: number;
  jobs: Job[];
  current: boolean;
}
const { ATTEMPTS, retryPlan, runKind } = (await import("../scripts/retry-stalled.mjs" as string)) as {
  ATTEMPTS: Record<Facts["kind"], number>;
  retryPlan(facts: Facts): { retry?: string; leave?: string; giveUp?: string };
  runKind(run: { name: string; event: string; head_branch: string }): string | undefined;
};

const passed: Job = { name: "Check", conclusion: "success", annotations: [] };
const skipped: Job = { name: "Publish and tag", conclusion: "skipped", annotations: [] };
const stalled: Job = {
  name: "Bundle / darwin-arm64",
  conclusion: "cancelled",
  annotations: [
    "The job was not acquired by Runner of type hosted even after multiple attempts",
    "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.",
  ],
};
const facts: Facts = { kind: "release", attempt: 1, jobs: [passed, stalled, skipped], current: true };

describe("a run whose jobs found no machine", () => {
  it("is run again", () => {
    expect(retryPlan(facts).retry).toContain("Bundle / darwin-arm64");
  });

  it("is left alone when a job failed, or was cancelled by somebody", () => {
    const failed: Job = { name: "Bundle / win32-x64", conclusion: "failure", annotations: ["Process completed with exit code 1."] };
    expect(retryPlan({ ...facts, jobs: [stalled, failed] }).leave).toContain("win32-x64");
    const byHand: Job = { name: "Bundle / darwin-x64", conclusion: "cancelled", annotations: ["The run was canceled by @someone."] };
    expect(retryPlan({ ...facts, jobs: [stalled, byHand] }).leave).toContain("darwin-x64");
    // The queue warning alone does not say that GitHub gave up.
    expect(retryPlan({ ...facts, jobs: [{ ...stalled, annotations: stalled.annotations.slice(1) }] }).leave).toBeDefined();
  });

  it("is left alone when nothing went wrong, or something newer took its place", () => {
    expect(retryPlan({ ...facts, jobs: [passed, skipped] }).leave).toBeDefined();
    expect(retryPlan({ ...facts, current: false }).leave).toBeDefined();
  });

  it("is given up in the end, within GitHub's 50 re-runs", () => {
    for (const kind of ["release", "pull_request"] as const) {
      expect(retryPlan({ ...facts, kind, attempt: ATTEMPTS[kind] - 1 }).retry).toBeDefined();
      expect(retryPlan({ ...facts, kind, attempt: ATTEMPTS[kind] }).giveUp).toBeDefined();
      expect(ATTEMPTS[kind]).toBeLessThanOrEqual(50);
    }
  });
});

describe("the runs it looks at", () => {
  it("are releases on main and pull requests", () => {
    expect(runKind({ name: "release", event: "push", head_branch: "main" })).toBe("release");
    expect(runKind({ name: "ci", event: "pull_request", head_branch: "fix" })).toBe("pull_request");
    // A dry run on a branch, the merge queue, and main's own checks.
    expect(runKind({ name: "release", event: "workflow_dispatch", head_branch: "fix" })).toBeUndefined();
    expect(runKind({ name: "ci", event: "merge_group", head_branch: "gh-readonly-queue/main/pr-1" })).toBeUndefined();
    expect(runKind({ name: "ci", event: "push", head_branch: "main" })).toBeUndefined();
  });
});
