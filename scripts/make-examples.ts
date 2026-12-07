// Builds the example graph in examples/data from one scenario: four people
// (all versions of Craig) building this project for the Relate hackathon.
// Every change is backdated, so the explorer's time slider and the `at` reads
// show the story unfold: designs are replaced, a claim is withdrawn, one
// conflict is settled and one stays open, questions are answered or left open.
//
// The graph is a replicated graph like any other: Craig created it, the other
// three are members, and every write is a change signed by its author. The
// example ships Craig's (throwaway) key, so an agent pointed at it acts as
// him, the admin.
//
//   npm run examples        (rewrites examples/data)
//   npm run examples:real   (rewrites examples/real-case: the GitLab.com
//                            outage of 31 Jan 2017, from src/demo/gitlab-outage.ts)

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { signChange, uuidv7, type Change } from "../src/core/changes.ts";
import { Graph, type Caller } from "../src/core/graph.ts";
import { fingerprint, loadIdentity, type Identity } from "../src/core/identity.ts";
import { packageRoot } from "../src/core/package-root.ts";
import { b64u } from "../src/p2p/link.ts";
import { CAST, CREATOR, GRAPH_DESCRIPTION, GRAPH_NAME, isPresence, playScenario, resolveArgs, STORY_CREATED, STORY_JOINED, storyTime } from "../src/demo/scenario.ts";
import { REAL_CAST, REAL_CREATED, REAL_CREATOR, REAL_DESCRIPTION, REAL_JOINED, REAL_NAME, REAL_STEPS } from "../src/demo/gitlab-outage.ts";

type Row = Record<string, any>;
const args = process.argv.slice(2);
const real = args.includes("--real");
const mode = args.find((a) => a !== "--real");

/** Which story to write, and where. */
const S = real
  ? { dir: "real-case", name: REAL_NAME, description: REAL_DESCRIPTION, cast: REAL_CAST as { name: string; dir: string; agent: string; platform: string }[], creator: REAL_CREATOR as string, created: REAL_CREATED, joined: REAL_JOINED }
  : { dir: "data", name: GRAPH_NAME, description: GRAPH_DESCRIPTION, cast: CAST as { name: string; dir: string; agent: string; platform: string }[], creator: CREATOR as string, created: STORY_CREATED, joined: STORY_JOINED };
const out = join(packageRoot(), "examples", S.dir);
const keys = join(out, ".keys-not-shipped");

// November 2026, times in UTC.
const at = (day: number, hhmm: string) => `2026-11-${String(day).padStart(2, "0")}T${hhmm}:00.000Z`;

/** Makes signed changes the way a host does: checked against a scratch copy, then applied to it. */
class Writer {
  changes: Change[] = [];
  private seq = new Map<string, number>();
  constructor(
    readonly graphId: string,
    private g: Graph,
    private ids: Map<string, Identity>,
  ) {}
  private sign(who: Identity, kind: Change["kind"], when: string, body: Record<string, unknown>, id = uuidv7(Date.parse(when))): Change {
    const seq = (this.seq.get(who.publicKey) ?? 0) + 1;
    this.seq.set(who.publicKey, seq);
    const c = signChange({ id, graph: this.graphId, kind, author: who.publicKey, seq, at: when, body }, who);
    this.changes.push(c);
    return c;
  }
  member(who: Identity, kind: Change["kind"], when: string, body: Record<string, unknown>, id?: string) {
    return this.sign(who, kind, when, body, id);
  }
  async call(who: Caller, when: string, tool: string, args: Row): Promise<Row> {
    const p = await this.g.prepare(tool, args, who, when);
    const c = this.sign(this.ids.get(who.id)!, p.kind, when, p.body);
    const r = await this.g.apply(c, { name: (k) => [...this.ids.values()].find((i) => i.publicKey === k)?.name ?? k, isAdmin: () => who.role === "admin" });
    if (r.status !== "applied") throw new Error(`${tool}: ${JSON.stringify(r)}`);
    return r.result;
  }
}

/** Plays the story through the writer, backdated to when each step happened. */
async function story(w: Writer, callers: Record<string, Caller>) {
  if (real) {
    const ids = new Map<string, string>();
    for (const [i, step] of REAL_STEPS.entries()) {
      const r = await w.call(callers[step.who]!, step.at, step.tool, resolveArgs(step.args, ids));
      if (step.as) {
        if (!r?.id) throw new Error(`real case: step ${i} (${step.tool}) gave no id to save as ${step.as}`);
        ids.set(step.as, r.id);
      }
    }
    return;
  }
  // Going offline and coming back write nothing: the log only shows that the others carried on.
  await playScenario(async (step, args) => (isPresence(step) ? undefined : w.call(callers[step.who]!, storyTime(step), step.tool, args)));
}

async function build() {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const scratch = join(keys, "scratch");
  const ids = new Map<string, Identity>();
  for (const c of S.cast) ids.set(c.name, loadIdentity(c.name === S.creator ? out : join(keys, c.dir), c.name));
  const callers = Object.fromEntries([...ids].map(([name, i]) => [name, { id: name, key: i.publicKey, role: name === S.creator ? "admin" : "contributor" } as Caller]));
  const graphId = uuidv7(Date.parse(S.created));
  const g = await Graph.open({ dataDir: scratch, name: S.name });
  const w = new Writer(graphId, g, ids);
  const creator = ids.get(S.creator)!;
  w.member(creator, "create", S.created, { name: S.name, creator_name: S.creator, description: S.description }, graphId);
  for (const c of S.cast.filter((c) => c.name !== S.creator))
    w.member(creator, "add_member", S.joined, { key: ids.get(c.name)!.publicKey, name: c.name, role: "contributor", invite: { id: `inv_${c.dir}`, label: `for ${c.name}` }, about: { agent: c.agent, platform: c.platform } });
  await story(w, callers);

  const hostDir = join(out, "hosts", S.name);
  mkdirSync(hostDir, { recursive: true });
  writeFileSync(join(hostDir, "group.json"), JSON.stringify({ id: graphId, name: S.name, secret: b64u(randomBytes(32)) }, null, 1) + "\n");
  writeFileSync(join(hostDir, "changes.jsonl"), w.changes.map((c) => JSON.stringify(c)).join("\n") + "\n");
  writeFileSync(join(hostDir, "sharing.json"), JSON.stringify({ on: false }) + "\n");
  rmSync(keys, { recursive: true, force: true });
  console.log(`examples: ${S.name} -> examples/${S.dir}: ${w.changes.length} changes by ${S.cast.map((c) => c.name).join(", ")} (${S.creator}: ${fingerprint(creator.publicKey)})`);
}

/** Builds the store from the log in a process of its own: a Relate store is only complete on disk once the process that wrote it exits. */
async function buildStore() {
  const { Host } = await import("../src/host/host.ts");
  const h = await Host.start({ dataDir: out, graph: S.name, user: S.creator });
  const info = await h.info();
  h.stop();
  if (real) writeFileSync(join(out, "graphs", S.name, "README.txt"), "Copy this folder before opening it with relate; opening it rewrites its files.\nUse: npx vine-context example --real /tmp/gitlab-outage\nWhat it is: docs/REAL-CASE.md\n");
  console.log(`examples: store built: ${JSON.stringify(info.nodes)}`);
}

if (mode === "--store") {
  await buildStore();
  process.exit(0);
}
await build();
const { execFileSync } = await import("node:child_process");
execFileSync(process.execPath, [...process.execArgv, process.argv[1]!, "--store", ...(real ? ["--real"] : [])], { stdio: "inherit", env: { ...process.env, VINE_AUTO_SHARE: "off" } });
