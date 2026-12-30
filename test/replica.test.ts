// Replicated graphs: every member keeps a full copy, and the online members
// keep each other in step over the mesh. These run real WebRTC between hosts
// in one process, with in-process signalling.

import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { copyFileSync } from "node:fs";
import { join as joinPath } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { signChange, uuidv7, type Change } from "../src/core/changes.js";
import { loadIdentity } from "../src/core/identity.js";
import { LocalHost } from "../src/host/client.js";
import { Host, placeReplica, readGroup, type HostOptions } from "../src/host/host.js";
import { joinWithCode } from "../src/p2p/join.js";
import { b64u, parseCode, unb64u } from "../src/p2p/link.js";
import { groupLink } from "../src/p2p/mesh.js";
import { memorySignaller, type SignalFactory } from "../src/p2p/signal.js";
import { tempDir } from "./helpers.js";

// Graphs share by default; the test config turns that off for the other tests.
process.env.VINE_AUTO_SHARE = "on";
const signal = memorySignaller(new EventEmitter());
const ice: string[] = [];
const running: Host[] = [];
afterAll(() => running.forEach((h) => h.stop()));

type Row = Record<string, any>;
const HOLD = 150;

interface Member {
  name: string;
  dataDir: string;
  graph: string;
  host: Host;
  local: LocalHost;
  events: { event: string; data: any }[];
  call(tool: string, args?: Record<string, unknown>): Promise<any>;
  restart(): Promise<void>;
  stop(): void;
}

async function member(name: string, graph: string, dataDir = tempDir(), extra: Partial<HostOptions> = {}): Promise<Member> {
  const m = { name, dataDir, graph, events: [] as { event: string; data: any }[] } as Member;
  const start = async () => {
    m.host = await Host.start({ dataDir, graph, user: name, signal, ice, holdMs: HOLD, log: process.env.VINE_TEST_LOG ? (msg) => console.log(`${Date.now() % 100000} ${name}: ${msg}`) : undefined, ...extra });
    running.push(m.host);
    m.local = await LocalHost.connect(m.host.socket);
    m.local.on("event", (e) => m.events.push(e));
  };
  await start();
  m.call = (tool, args = {}) => m.local.request("call", { tool, args });
  m.restart = async () => {
    m.stop();
    await start();
  };
  m.stop = () => {
    m.local.close();
    m.host.stop();
  };
  return m;
}

/** Joins `owner`'s graph with a fresh code, as join_graph does. */
async function join(owner: Member, name: string, opts: { role?: string; label?: string } = {}, extra: Partial<HostOptions> = {}): Promise<Member> {
  const { code } = await owner.local.request<{ code: string }>("share", opts);
  const dataDir = tempDir();
  const welcome = await joinWithCode(parseCode(code), loadIdentity(dataDir, name), { signal, ice, about: { agent: "test-agent", platform: "testOS" } });
  expect(placeReplica(dataDir, welcome.graph.name, welcome.graph, welcome.changes)).toBe(true);
  return member(name, welcome.graph.name, dataDir, extra);
}

/**
 * A machine that can go silent without closing anything, as one does when it
 * sleeps or drops off its network: while silent, nothing it sends reaches the
 * relays or its links, and nothing from the relays reaches it.
 */
function silencer() {
  let silent = false;
  let mesh: { send?: unknown } | undefined;
  const gated: SignalFactory = (link, onMessage) => {
    const s = signal(link, (m) => silent || onMessage(m));
    return { ...s, send: async (m) => (silent ? false : s.send(m)) };
  };
  return {
    signal: gated,
    /** Goes silent: the host's links stay open, but none of its frames (pongs included) leave. */
    silence(host: Host) {
      silent = true;
      mesh = (host as unknown as { mesh: { send?: unknown } }).mesh;
      mesh.send = () => undefined;
    },
    wake() {
      silent = false;
      delete mesh?.send; // the mesh's own send again
    },
  };
}

const waitFor = async (cond: () => boolean | Promise<boolean>, ms = 20_000) => {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 50));
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const texts = async (m: Member) => ((await m.call("beliefs", {})) as Row[]).map((r) => r.text).sort();
const has = (m: Member, text: string) => async () => (await texts(m)).includes(text);
let n = 0;

describe("replicated graphs", () => {
  it("joins with a code: a full copy at once, everyone told, the code tied to that machine", async () => {
    const alice = await member("alice", `team${++n}`);
    await alice.call("add_claim", { text: "Written before bob joined" });
    const bob = await join(alice, "bob", { label: "for bob" });
    // Bob's copy has alice's claim straight away, before any sync.
    expect(await texts(bob)).toEqual(["Written before bob joined"]);
    const info = await bob.local.request<Row>("info");
    expect(info.you).toMatchObject({ name: "bob", role: "contributor" });
    expect(info.people.map((p: Row) => p.name).sort()).toEqual(["alice", "bob"]);
    // Alice's sessions are told who joined.
    await waitFor(() => alice.events.some((e) => e.event === "joined"));
    expect(alice.events.find((e) => e.event === "joined")!.data).toMatchObject({ name: "bob", role: "contributor", invite: { label: "for bob" }, agent: "test-agent", platform: "testOS" });
    // Someone else using bob's code is turned away.
    const status = await alice.local.request<Row>("status");
    const used = status.invites.find((i: Row) => i.label === "for bob");
    expect(used).toMatchObject({ state: "used", for: { name: "bob" } });
  });

  it("syncs writes both ways once they leave the hold; Undo in the hold means it never leaves", async () => {
    const alice = await member("alice", `team${++n}`);
    const bob = await join(alice, "bob");
    await waitFor(async () => (await bob.local.request<Row>("status")).links.some((l: Row) => l.state === "active"));

    const kept = await bob.call("add_claim", { text: "Bob's shared claim" });
    expect(kept.shared_at).toBeDefined();
    const oops = await bob.call("add_claim", { text: "My home address is 1 Secret Street" });
    expect(await bob.local.request("take_back", { id: oops.change })).toMatchObject({ taken_back: oops.change });
    await alice.call("add_claim", { text: "Alice's shared claim" });

    await waitFor(has(alice, "Bob's shared claim"));
    await waitFor(has(bob, "Alice's shared claim"));
    await sleep(HOLD * 3);
    expect(await texts(alice)).not.toContain("My home address is 1 Secret Street");
    expect(await texts(bob)).not.toContain("My home address is 1 Secret Street");
    // After the hold, it can only be withdrawn.
    await expect(bob.local.request("take_back", { id: kept.change })).rejects.toThrow(/already been shared/);
  });

  it("catches up after being offline, and members sync with each other while the creator is away", async () => {
    const alice = await member("alice", `team${++n}`);
    const bob = await join(alice, "bob");
    const carol = await join(alice, "carol");
    await waitFor(async () => (await bob.local.request<Row>("status")).people.length === 3);

    // Bob goes offline; alice writes; bob comes back and catches up.
    bob.stop();
    await alice.call("add_claim", { text: "Written while bob was away" });
    await bob.restart();
    await waitFor(has(bob, "Written while bob was away"));

    // Bob writes offline, from his own copy.
    await bob.local.request("unshare");
    await bob.call("add_claim", { text: "Written by bob offline" });
    await sleep(HOLD * 2);
    expect(await texts(bob)).toContain("Written by bob offline");

    // Alice (the creator) goes away. Bob comes online; carol gets bob's write from bob.
    alice.stop();
    await bob.local.request("start_sharing");
    await waitFor(has(carol, "Written by bob offline"));
    await carol.call("add_claim", { text: "Carol wrote while alice was away" });
    await waitFor(has(bob, "Carol wrote while alice was away"));

    // Alice comes back and has everything.
    await alice.restart();
    await waitFor(has(alice, "Carol wrote while alice was away"));
    await waitFor(has(alice, "Written by bob offline"));
  });

  it("applies roles everywhere: a reader can't write, and a removed member's later writes are refused", async () => {
    const alice = await member("alice", `team${++n}`);
    const bob = await join(alice, "bob", { role: "reader" });
    const carol = await join(alice, "carol");
    await expect(bob.call("add_claim", { text: "A reader's write" })).rejects.toThrow(/needs the contributor role/);

    await alice.local.request("set_role", { name: "bob", role: "contributor" });
    await waitFor(async () => (await bob.local.request<Row>("info")).you.role === "contributor");
    await bob.call("add_claim", { text: "Now bob can write" });
    await waitFor(has(alice, "Now bob can write"));

    // The removal reaches carol over a link she already has: once removed, nobody sets up a new one with her.
    await waitFor(has(carol, "Now bob can write"));
    await waitFor(async () => (await alice.local.request<Row>("status")).links.filter((l: Row) => l.state === "active").length === 2);
    await alice.local.request("remove", { name: "carol" });
    await waitFor(async () => (await bob.local.request<Row>("info")).people.find((p: Row) => p.name === "carol")?.removed_at);
    await waitFor(() => carol.events.some((e) => e.event === "removed"));
    await expect(carol.call("add_claim", { text: "Carol after removal" })).rejects.toThrow(/removed/);
    // Carol still has her copy to read.
    expect(await texts(carol)).toContain("Now bob can write");
  });

  it("refuses a removed member's backdated write on every machine, whichever order it arrives in", async () => {
    const alice = await member("alice", `team${++n}`);
    const bob = await join(alice, "bob");
    const carol = await join(alice, "carol");
    await carol.call("add_claim", { text: "Carol, while a member" });
    await waitFor(has(alice, "Carol, while a member"));
    await waitFor(has(bob, "Carol, while a member"));
    const before = new Date(Date.now() - 1).toISOString();
    await sleep(20);

    await alice.local.request("remove", { name: "carol" });
    await waitFor(async () => (await bob.local.request<Row>("info")).people.find((p: Row) => p.name === "carol")?.removed_at);
    // The removal says what alice held of carol's changes.
    const log = (m: Member) => (m.host as any).log as { all(): Change[]; nextSeq(author: string): number };
    const removal = log(alice).all().find((c) => c.kind === "remove_member")!;
    const me = loadIdentity(carol.dataDir, "carol");
    expect(removal.body.cutoff).toEqual({ "": log(alice).nextSeq(me.publicKey) - 1 });

    // Carol's machine, changed to lie: a claim dated before her removal, numbered next, and one in a lane of its own.
    const forge = (text: string, extra: { seq: number; lane?: string }) =>
      signChange({ id: uuidv7(), graph: removal.graph, kind: "claim", author: me.publicKey, ...extra, at: before,
        body: { node: `c_${uuidv7()}`, text, source: null, about_from: null, about_to: null, supports: [], contradicts: [], replaces: [], answers: [] } }, me);
    const forged = [forge("Carol, backdated", { seq: log(alice).nextSeq(me.publicKey) }), forge("Carol, in a new lane", { seq: 1, lane: "afterwards1" })];
    // bob hears them before he could have heard anything else; alice, after.
    expect(await bob.host.receive(forged)).toHaveLength(2);
    expect(await alice.host.receive([...forged].reverse())).toHaveLength(2);
    for (const m of [alice, bob]) {
      expect(await texts(m)).toEqual(["Carol, while a member"]);
      const refused = [...((m.host as any).refused as Map<string, string>)].map(([id, reason]) => ({ id, reason }));
      expect(refused.map((r: Row) => r.id).sort()).toEqual(forged.map((c) => c.id).sort());
      expect(refused[0]!.reason).toMatch(/dated before its author was removed or demoted/);
    }
    // And a machine that builds its store again from the log reaches the same graph.
    await bob.restart();
    expect(await texts(bob)).toEqual(["Carol, while a member"]);
  });

  it("ends up with the same graph on every machine", async () => {
    const alice = await member("alice", `team${++n}`);
    const bob = await join(alice, "bob");
    const carol = await join(alice, "carol");
    const everyone = [alice, bob, carol];
    await waitFor(async () => {
      for (const m of everyone) if ((await m.local.request<Row>("status")).links.filter((l: Row) => l.state === "active").length < 2) return false;
      return true;
    });
    const claims: Record<string, string> = {};
    for (let i = 0; i < 12; i++) {
      const m = everyone[i % 3]!;
      const ids = Object.values(claims);
      const args: Record<string, unknown> = { text: `Claim ${i} by ${m.name}` };
      if (ids.length && i % 2) args.supports = [ids[(i * 7) % ids.length]];
      try {
        const r = await m.call("add_claim", args);
        claims[`c${i}`] = r.id;
      } catch {
        // a support target this member hasn't received yet: fine, skip it
      }
    }
    const snap = async (m: Member) => {
      const s = await m.local.request<Row>("snapshot", { limit: 1000 });
      return JSON.stringify({ nodes: s.nodes.map((x: Row) => x.id).sort(), edges: s.edges.map((e: Row) => `${e.source}>${e.type}>${e.target}`).sort() });
    };
    await waitFor(async () => {
      const all = await Promise.all(everyone.map(snap));
      return new Set(all).size === 1 && JSON.parse(all[0]!).nodes.length === Object.keys(claims).length;
    }, 30_000);
  });

  it("tells each member what others' changes mean for them: replaced, answered, conflicts, unsettled and possible overlaps", async () => {
    const alice = await member("alice", `team${++n}`);
    const old = await alice.call("add_claim", { text: "The outage lasts 4 minutes" });
    const pool = await alice.call("add_claim", { text: "The firmware update causes the nightly drop" });
    const why = await alice.call("ask_question", { text: "Why does the WAN drop every night?" });
    await alice.call("add_claim", { text: "The orders database connection pool ran out at 13:57 on Monday" });
    await alice.local.request("describe_context", { description: "Our home network outage investigation" });
    const bob = await join(alice, "bob");
    const carol = await join(alice, "carol");
    // The description reached the newcomers with the log, and a joiner gets a briefing.
    expect((await bob.local.request<Row>("info")).description).toBe("Our home network outage investigation");
    const brief = await bob.local.request<Row>("briefing");
    expect(brief).toMatchObject({ holds: { Claim: 3, Question: 1 }, open_question_count: 1, open_questions: [expect.objectContaining({ text: "Why does the WAN drop every night?", by: "alice" })] });
    await waitFor(async () => (await alice.local.request<Row>("status")).links.filter((l: Row) => l.state === "active").length === 2);
    await waitFor(async () => (await bob.local.request<Row>("status")).links.filter((l: Row) => l.state === "active").length === 2);

    await bob.call("add_claim", { text: "The outage lasts 6 minutes", replaces: [old.id] });
    await bob.call("add_claim", { text: "The ISP restarts the ONT every night", answers: [why.id], contradicts: [pool.id] });
    await carol.call("add_claim", { text: "The outage lasts 5 minutes", replaces: [old.id] });
    await bob.call("add_claim", { text: "The orders database connection pool ran out of connections at 13:57" });

    const lines = () => alice.events.filter((e) => e.event === "digest").flatMap((e) => e.data.lines as string[]);
    const expected = [
      /bob replaced your claim c_\S+ "The outage lasts 4 minutes" with c_\S+ "The outage lasts 6 minutes"/,
      /bob answered your question q_\S+ "Why does the WAN drop every night\?": c_\S+ "The ISP restarts the ONT every night"/,
      /New conflict: bob's claim c_\S+ "The ISP restarts the ONT every night" contradicts your claim c_\S+ "The firmware update causes the nightly drop"/,
      /Unsettled: 2 current claims replace c_\S+ "The outage lasts 4 minutes"/,
      /Possible overlap: bob's new claim c_\S+ "The orders database connection pool ran out of connections at 13:57" and alice's claim/,
    ];
    // Each arrives in its own sync: wait for all of them.
    await waitFor(() => expected.every((re) => re.test(lines().join("\n"))), 30_000).catch(() => {
      throw new Error(`digest lines so far:\n${lines().join("\n")}`);
    });
    // The mod's feed carries the latest digest too.
    expect((await alice.local.request<Row>("activity")).digest.length).toBeGreaterThan(0);
    // Bob's own writes aren't news to bob.
    expect(bob.events.filter((e) => e.event === "digest").flatMap((e) => e.data.lines).join("\n")).not.toMatch(/bob replaced/);
  });

  it("keeps sharing across a restart, and going offline stays off", async () => {
    const alice = await member("alice", `team${++n}`);
    expect((await alice.local.request<Row>("status")).sharing).toBe(true);
    await alice.restart();
    expect((await alice.local.request<Row>("status")).sharing).toBe(true);
    await alice.local.request("unshare");
    await alice.restart();
    expect((await alice.local.request<Row>("status")).sharing).toBe(false);
  });

  it("turns away a second machine using a code that's already been used", async () => {
    const alice = await member("alice", `team${++n}`);
    const { code } = await alice.local.request<{ code: string }>("share", {});
    const bobDir = tempDir();
    await joinWithCode(parseCode(code), loadIdentity(bobDir, "bob"), { signal, ice });
    await expect(joinWithCode(parseCode(code), loadIdentity(tempDir(), "mallory"), { signal, ice })).rejects.toThrow(/already been used on another machine/);
    // The machine it belongs to can use it again (say, to fetch the graph again).
    await expect(joinWithCode(parseCode(code), loadIdentity(bobDir, "bob"), { signal, ice })).resolves.toMatchObject({ graph: { name: alice.graph } });
  });

  it("lets in only one of two machines that use a code at the same moment", async () => {
    for (let round = 0; round < 5; round++) {
      const alice = await member("alice", `team${++n}`);
      const { code } = await alice.local.request<{ code: string }>("share", {});
      const tries = await Promise.allSettled(["bob", "mallory"].map((who) => joinWithCode(parseCode(code), loadIdentity(tempDir(), who), { signal, ice })));
      expect(tries.filter((t) => t.status === "fulfilled")).toHaveLength(1);
      expect((tries.find((t) => t.status === "rejected") as PromiseRejectedResult).reason.message).toMatch(/already been used on another machine/);
      expect((await alice.local.request<Row>("status")).people).toHaveLength(2);
      alice.stop();
    }
  });

  it("doesn't let a member use up a code meant for someone else", async () => {
    const alice = await member("alice", `team${++n}`);
    const first = await alice.local.request<{ code: string }>("share", { label: "for bob" });
    const bobDir = tempDir();
    await joinWithCode(parseCode(first.code), loadIdentity(bobDir, "bob"), { signal, ice });
    const second = await alice.local.request<{ code: string }>("share", { label: "for carol", role: "admin" });
    await expect(joinWithCode(parseCode(second.code), loadIdentity(bobDir, "bob"), { signal, ice })).rejects.toThrow(/already in this graph/);
    const status = await alice.local.request<Row>("status");
    expect(status.invites.find((i: Row) => i.label === "for carol")).toMatchObject({ state: "open", for: null });
    expect(status.people.find((p: Row) => p.name === "bob").role).toBe("contributor");
    // The code still works for the person it was made for.
    await expect(joinWithCode(parseCode(second.code), loadIdentity(tempDir(), "carol"), { signal, ice })).resolves.toMatchObject({ role: "admin" });
    // And bob's own code still lets his machine back in.
    await expect(joinWithCode(parseCode(first.code), loadIdentity(bobDir, "bob"), { signal, ice })).resolves.toMatchObject({ graph: { name: alice.graph } });
  });

  it("drops a link that goes silent without closing, and links and catches up again when the member is back", async () => {
    const timing = { meshTiming: { pingMs: 100, helloMs: 300 } };
    const said: string[] = [];
    const alice = await member("alice", `team${++n}`, tempDir(), { ...timing, log: (m) => said.push(m) });
    const quiet = silencer();
    const bob = await join(alice, "bob", {}, { ...timing, signal: quiet.signal });
    const linked = async (m: Member) => (await m.local.request<Row>("status")).links.filter((l: Row) => l.state === "active").length;
    await waitFor(async () => (await linked(alice)) === 1 && (await linked(bob)) === 1);

    // Bob stops answering, pings included. Nothing closes, so only the silence can tell alice.
    quiet.silence(bob.host);
    await waitFor(async () => (await linked(alice)) === 0);
    expect(said.filter((m) => /^no word from .* reconnecting$/.test(m))).toHaveLength(1);
    expect(said.some((m) => /^closing link .*: silent$/.test(m))).toBe(true);
    expect((await alice.local.request<Row>("status")).people.find((p: Row) => p.name === "bob").online).toBe(false);

    // What alice writes meanwhile has nowhere to go.
    await alice.call("add_claim", { text: "Written while bob was silent" });
    await sleep(HOLD * 3);
    expect(await texts(bob)).not.toContain("Written while bob was silent");

    // Bob is back: the two link again through the room, and bob catches up.
    quiet.wake();
    await waitFor(has(bob, "Written while bob was silent"));
    expect(await linked(alice)).toBe(1);
    // The new link stays up while pings are answered.
    await sleep(600);
    expect(await linked(alice)).toBe(1);
    expect(said.filter((m) => /^no word from/.test(m))).toHaveLength(1);
  });

  // Quick hellos, so members find each other again fast after a change of rooms.
  const quick: Partial<HostOptions> = { meshTiming: { helloMs: 300 }, rekeyWaitMs: 200 };
  const status = (m: Member) => m.local.request<Row>("status");
  const secretOf = (m: Member) => readGroup(m.dataDir, m.graph)!.secret;
  const settled = (m: Member, changes: number) => async () => {
    const s = (await status(m)).secret;
    return s.changes === changes && s.in_use && s.earlier_rooms === 0;
  };
  /** Counts what is said in a group secret's room for a while, as someone holding that secret would hear it. */
  const overhear = async (m: Member, secret: string, changed: boolean, ms = 1000) => {
    let heard = 0;
    const id = readGroup(m.dataDir, m.graph)!.id;
    const ear = signal(groupLink(id, unb64u(secret), changed), () => heard++);
    await sleep(ms);
    ear.close();
    return heard;
  };

  it("changes the group secret when someone is removed: the rest move rooms, and the removed member's secret opens nothing", async () => {
    const alice = await member("alice", `team${++n}`, tempDir(), quick);
    const bob = await join(alice, "bob", {}, quick);
    const carol = await join(alice, "carol", {}, quick);
    await waitFor(async () => (await status(bob)).links.filter((l: Row) => l.state === "active").length === 2);
    const first = secretOf(alice);
    expect((await status(alice)).secret).toEqual({ changes: 0, in_use: true, earlier_rooms: 0 });
    expect(await overhear(alice, first, false)).toBeGreaterThan(0);

    await alice.local.request("remove", { name: "carol" });
    await waitFor(settled(alice, 1));
    await waitFor(settled(bob, 1));
    expect(secretOf(alice)).not.toBe(first);
    expect(secretOf(bob)).toBe(secretOf(alice));
    // Carol was told she was removed, and was never given the new secret.
    await waitFor(() => carol.events.some((e) => e.event === "removed"));
    expect(secretOf(carol)).toBe(first);

    // A secret that isn't the one the log names is ignored, whoever sends it.
    (bob.host as unknown as { onSecret(s: string, from: string): void }).onSecret(b64u(randomBytes(32)), alice.host.me);
    await bob.local.request("sync");
    expect(secretOf(bob)).toBe(secretOf(alice));

    // The two still find each other after a restart, in the new room; nothing is said in the old one.
    await bob.restart();
    await alice.call("add_claim", { text: "Written after carol was removed" });
    await waitFor(has(bob, "Written after carol was removed"));
    expect((await status(bob)).secret).toEqual({ changes: 1, in_use: true, earlier_rooms: 0 });
    expect(await overhear(alice, first, false)).toBe(0);
    expect(await overhear(alice, secretOf(alice), true)).toBeGreaterThan(0);
    expect(await texts(carol)).not.toContain("Written after carol was removed");
  });

  it("gives the new secret to a member who was away when it changed", async () => {
    const alice = await member("alice", `team${++n}`, tempDir(), quick);
    const bob = await join(alice, "bob", {}, quick);
    const carol = await join(alice, "carol", {}, quick);
    await waitFor(async () => (await status(alice)).links.filter((l: Row) => l.state === "active").length === 2);
    const first = secretOf(alice);

    bob.stop();
    await alice.local.request("remove", { name: "carol" });
    await alice.call("add_claim", { text: "Written while bob was away" });
    // Alice has moved, and stays in the earlier room for bob.
    await waitFor(async () => (await status(alice)).secret.changes === 1);
    expect((await status(alice)).secret).toEqual({ changes: 1, in_use: true, earlier_rooms: 1 });
    expect(secretOf(bob)).toBe(first);

    // Bob comes back with the old secret, is found in its room, and gets the log and the new secret.
    await bob.restart();
    await waitFor(has(bob, "Written while bob was away"));
    await waitFor(settled(bob, 1));
    await waitFor(settled(alice, 1)); // everyone has it now: alice leaves the earlier room
    expect(secretOf(bob)).toBe(secretOf(alice));
    carol.stop();
  });

  const toldRemoved = (m: Member) => () => m.events.some((e) => e.event === "removed");

  it("tells someone removed while they were offline when they come back, and nothing else that happened since", async () => {
    const alice = await member("alice", `team${++n}`, tempDir(), quick);
    const bob = await join(alice, "bob", {}, quick);
    const carol = await join(alice, "carol", {}, quick);
    await waitFor(async () => (await status(alice)).links.filter((l: Row) => l.state === "active").length === 2);
    const first = secretOf(alice);

    bob.stop();
    await alice.local.request("remove", { name: "bob" });
    await alice.call("add_claim", { text: "Written after bob was removed" });
    // Carol, who is no admin, leaves the earlier room. Alice stays for bob, but says nothing there.
    await waitFor(settled(carol, 1));
    await waitFor(() => readGroup(alice.dataDir, alice.graph)!.previous?.every((p) => p.quiet) === true);
    expect((await status(alice)).secret).toEqual({ changes: 1, in_use: true, earlier_rooms: 1 });
    expect(await overhear(alice, first, false)).toBe(0);
    const dave = await join(alice, "dave", {}, quick);
    // Alice still knows bob is to be told after a restart.
    await alice.restart();

    const before = (await alice.local.request<Row>("sync")).changes;
    await bob.restart();
    await waitFor(toldRemoved(bob));
    await expect(bob.call("add_claim", { text: "Bob after removal" })).rejects.toThrow(/removed/);
    const info = await bob.local.request<Row>("info");
    expect(info.people.find((p: Row) => p.name === "bob").removed_at).toBeTruthy();
    expect(info.people.map((p: Row) => p.name)).not.toContain("dave");
    expect(await texts(bob)).not.toContain("Written after bob was removed");
    expect(secretOf(bob)).toBe(first);
    expect((await alice.local.request<Row>("sync")).changes).toBe(before);
    // Bob has heard, so alice leaves the earlier room, and bob isn't shown as linked.
    await waitFor(settled(alice, 1));
    expect((await status(alice)).people.find((p: Row) => p.name === "bob").online).toBe(false);
    dave.stop();
    carol.stop();
  });

  it("tells someone removed by a member who became an admin while they were away, and the other admins stop waiting", async () => {
    const alice = await member("alice", `team${++n}`, tempDir(), quick);
    const bob = await join(alice, "bob", {}, quick);
    const carol = await join(alice, "carol", {}, quick);
    await waitFor(async () => (await status(bob)).people.length === 3);
    bob.stop();
    await alice.local.request("set_role", { name: "carol", role: "admin" });
    await waitFor(async () => (await carol.local.request<Row>("info")).you.role === "admin");
    await carol.local.request("remove", { name: "bob" });
    await waitFor(async () => (await status(alice)).secret.changes === 1 && (await status(alice)).secret.in_use);
    await bob.restart();
    await waitFor(toldRemoved(bob));
    await waitFor(settled(alice, 1));
    await waitFor(settled(carol, 1));
  });

  it("tells someone who was linked but silent when they were removed, once they are back", async () => {
    const timing: Partial<HostOptions> = { meshTiming: { pingMs: 100, helloMs: 300 } };
    const alice = await member("alice", `team${++n}`, tempDir(), timing);
    const quiet = silencer();
    const bob = await join(alice, "bob", {}, { ...timing, signal: quiet.signal });
    await waitFor(async () => (await status(alice)).links.some((l: Row) => l.state === "active"));
    // Asleep: alice still counts bob as linked, and sends the removal to nobody.
    quiet.silence(bob.host);
    (bob.host as unknown as { mesh: { onFrame: unknown } }).mesh.onFrame = () => undefined;
    await alice.local.request("remove", { name: "bob" });
    await sleep(1500);
    expect(toldRemoved(bob)()).toBe(false);
    delete (bob.host as unknown as { mesh: { onFrame?: unknown } }).mesh.onFrame;
    quiet.wake();
    await waitFor(toldRemoved(bob));
  });

  it("ends on one secret when two admins remove different people while apart", async () => {
    const alice = await member("alice", `team${++n}`, tempDir(), quick);
    const bob = await join(alice, "bob", { role: "admin" }, quick);
    const carol = await join(alice, "carol", {}, quick);
    const dave = await join(alice, "dave", {}, quick);
    await waitFor(async () => (await status(bob)).people.length === 4 && (await status(alice)).people.length === 4);

    await alice.local.request("unshare");
    await bob.local.request("unshare");
    await alice.local.request("remove", { name: "carol" });
    await bob.local.request("remove", { name: "dave" });
    expect(secretOf(alice)).not.toBe(secretOf(bob));

    // Back together, they meet in the room of the secret both started with. Each one's new secret
    // was made without knowing of the other's removal, so the later one is changed once more.
    await alice.local.request("start_sharing");
    await bob.local.request("start_sharing");
    await waitFor(settled(alice, 3));
    await waitFor(settled(bob, 3));
    expect(secretOf(alice)).toBe(secretOf(bob));
    for (const m of [alice, bob]) {
      const people = (await status(m)).people.filter((p: Row) => !p.removed_at).map((p: Row) => p.name);
      expect(people.sort()).toEqual(["alice", "bob"]);
    }
    for (const gone of [carol, dave]) expect([secretOf(alice)]).not.toContain(secretOf(gone));
    carol.stop();
    dave.stop();
  });

  it("stops waiting to tell someone they were removed when they heard it from another member", async () => {
    const alice = await member("alice", `team${++n}`, tempDir(), quick);
    const bob = await join(alice, "bob", {}, quick);
    const carol = await join(alice, "carol", {}, quick);
    await waitFor(async () => (await status(bob)).people.length === 3 && (carol.host as any).mesh.present().length === 2);
    await alice.local.request("unshare");
    await alice.local.request("remove", { name: "carol" });

    // Alice doesn't get to tell carol, and carol's machine goes before it answers bob.
    await alice.local.request("start_sharing");
    (alice.host as any).mesh.o.farewell = () => undefined;
    const mesh = (carol.host as any).mesh;
    const send = mesh.send;
    mesh.send = function (l: unknown, m: Row) {
      if (m.t !== "pong") send.call(this, l, m);
    };
    await waitFor(() => carol.events.some((e) => e.event === "removed"));
    await waitFor(settled(alice, 1));
    expect((await status(bob)).secret.earlier_rooms).toBe(0);
  });

  it("numbers a machine's changes in a new lane after it fetches the graph again", async () => {
    const alice = await member("alice", `team${++n}`);
    const { code } = await alice.local.request<{ code: string }>("share", {});
    const lost = tempDir();
    const bobId = loadIdentity(lost, "bob");
    const fetch = async (dataDir: string) => {
      const welcome = await joinWithCode(parseCode(code), loadIdentity(dataDir, "bob"), { signal, ice });
      expect(placeReplica(dataDir, welcome.graph.name, welcome.graph, welcome.changes, bobId.publicKey)).toBe(true);
      return member("bob", welcome.graph.name, dataDir);
    };
    const before = await fetch(lost);
    expect(readGroup(lost, before.graph)!.lane).toBeUndefined();
    await before.call("add_claim", { text: "Bob's first" });
    await before.call("add_claim", { text: "Bob's second" });
    await waitFor(has(alice, "Bob's second"));
    before.stop();

    // Bob's machine loses its copy, keeps its key, and uses its code again.
    const again = tempDir();
    copyFileSync(joinPath(lost, "identity.json"), joinPath(again, "identity.json"));
    const bob = await fetch(again);
    const lane = readGroup(again, bob.graph)!.lane;
    expect(lane).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect(await texts(bob)).toContain("Bob's second");
    await bob.call("add_claim", { text: "Bob's third, after fetching again" });
    await waitFor(has(alice, "Bob's third, after fetching again"));
    // It didn't take the next number after the ones it was handed: it began again in its lane.
    const have = (await alice.local.request<Row>("sync")).have;
    expect(have[bobId.publicKey]).toBe(2);
    expect(have[`${bobId.publicKey}:${lane}`]).toBe(1);
  });

  it("keeps a write that was still held when the host stopped, and sends it on the next start", async () => {
    const alice = await member("alice", `team${++n}`);
    const bob = await join(alice, "bob");
    alice.host.stop();
    // Writing straight to the store isn't possible without a host: use bob, and stop him mid-hold.
    await bob.call("add_claim", { text: "Held when bob stopped" });
    bob.stop();
    await alice.restart();
    await bob.restart();
    await waitFor(has(alice, "Held when bob stopped"));
  });
  it("holds every member to a post-quantum signature: a change signed with Ed25519 alone is refused", async () => {
    const alice = await member("alice", "pq-new");
    const bob = await join(alice, "bob");
    expect(alice.host.postQuantum()).toMatchObject({ members: 2, members_with_key: 2, without_key: [] });
    // What someone who had forged bob's Ed25519 key could make: a well-signed claim, without his ML-DSA signature.
    const me = loadIdentity(bob.dataDir, "bob");
    const now = Date.now();
    const { pqsig: _, ...forged } = signChange(
      { id: uuidv7(now), graph: readGroup(alice.dataDir, "pq-new")!.id, kind: "claim", author: me.publicKey, seq: 1, lane: "forgedlane", at: new Date(now).toISOString(), body: { node: `c_${uuidv7()}`, text: "Forged as bob", source: null, about_from: null, about_to: null, supports: [], contradicts: [], replaces: [], answers: [] } },
      me,
    );
    await alice.host.receive([forged]);
    expect([...(alice.host as any).refused.values()]).toEqual(["it lacks its author's post-quantum signature"]);
    expect(await texts(alice)).not.toContain("Forged as bob");
    // His own writes still count.
    await bob.call("add_claim", { text: "Really bob" });
    await waitFor(has(alice, "Really bob"));
  });

  it("registers a key for each member of a graph from before post-quantum keys, and holds them to it from then on", async () => {
    // A graph as an older vine left it: Ed25519 signatures only, no keys named.
    const dirs = { alice: tempDir(), bob: tempDir() };
    const [a, b] = [loadIdentity(dirs.alice, "alice"), loadIdentity(dirs.bob, "bob")];
    const t = Date.now() - 60_000;
    const id = uuidv7(t);
    const older = (c: Change): Change => {
      const { pqsig: _, ...rest } = c;
      return rest;
    };
    const log = [
      older(signChange({ id, graph: id, kind: "create", author: a.publicKey, seq: 1, at: new Date(t).toISOString(), body: { name: "pq-old", creator_name: "alice" } }, a)),
      older(signChange({ id: uuidv7(t + 1), graph: id, kind: "add_member", author: a.publicKey, seq: 2, at: new Date(t + 1).toISOString(), body: { key: b.publicKey, name: "bob", role: "contributor" } }, a)),
      older(signChange({ id: uuidv7(t + 2), graph: id, kind: "claim", author: b.publicKey, seq: 1, at: new Date(t + 2).toISOString(), body: { node: `c_${uuidv7()}`, text: "From before the keys", source: null, about_from: null, about_to: null, supports: [], contradicts: [], replaces: [], answers: [] } }, b)),
    ];
    const group = { id, name: "pq-old", secret: b64u(randomBytes(32)) };
    for (const d of Object.values(dirs)) expect(placeReplica(d, "pq-old", group, log)).toBe(true);

    const alice = await member("alice", "pq-old", dirs.alice);
    // Alone, alice has registered hers; bob's vine hasn't opened the graph yet.
    expect(alice.host.postQuantum()).toMatchObject({ members: 2, members_with_key: 1, without_key: ["bob"] });
    const bob = await member("bob", "pq-old", dirs.bob);
    await waitFor(() => alice.host.postQuantum().members_with_key === 2 && bob.host.postQuantum().members_with_key === 2);
    await waitFor(has(alice, "From before the keys"));
    await waitFor(has(bob, "From before the keys"));

    // From now on bob's Ed25519 signature alone isn't enough, whatever date the change gives.
    const forged = older(signChange({ id: uuidv7(t + 3), graph: id, kind: "claim", author: b.publicKey, seq: 1, lane: "forgedlane", at: new Date(t + 3).toISOString(), body: { node: `c_${uuidv7()}`, text: "Backdated as bob", source: null, about_from: null, about_to: null, supports: [], contradicts: [], replaces: [], answers: [] } }, b));
    await alice.host.receive([forged]);
    expect([...(alice.host as any).refused.values()]).toEqual(["it lacks its author's post-quantum signature"]);
    expect(await texts(alice)).not.toContain("Backdated as bob");
    await bob.call("add_claim", { text: "Bob after the keys" });
    await waitFor(has(alice, "Bob after the keys"));
    // And a restart finds nothing more to register.
    const before = (alice.host as any).log.size;
    await alice.restart();
    expect((alice.host as any).log.size).toBe(before);
  });
  it("starts again while the host it replaces is still applying changes: the new one waits for the store", async () => {
    const alice = await member("alice", "busy-restart");
    const me = loadIdentity(tempDir(), "carol");
    const graph = readGroup(alice.dataDir, "busy-restart")!.id;
    await alice.host.receive([]);
    const add = (alice.host as any).signNow("add_member", { key: me.publicKey, name: "carol", role: "contributor", pq: me.pqPublicKey });
    const t = Date.parse(add.at) + 1;
    const claims = Array.from({ length: 40 }, (_, i) =>
      signChange({ id: uuidv7(t + i), graph, kind: "claim", author: me.publicKey, seq: i + 1, at: new Date(t + i).toISOString(),
        body: { node: `c_${uuidv7()}`, text: `Carol's claim ${i}`, source: null, about_from: null, about_to: null, supports: [], contradicts: [], replaces: [], answers: [] } }, me));
    // Not waited for: the host is stopped and started with these still going into the store.
    const applying = alice.host.receive([add, ...claims]);
    await alice.restart();
    await applying.catch(() => undefined);
    await waitFor(has(alice, "Carol's claim 39"));
  });

  it("leaves two members at the relays; one who volunteers is among them, restarts included", async () => {
    const extra: Partial<HostOptions> = { meshTiming: { beatMs: 300, helloMs: 300, calmMs: 600, settleMs: 0 } };
    const alice = await member("alice", `team${++n}`, tempDir(), extra);
    const others: Member[] = [];
    for (const name of ["bob", "cat", "dan"]) others.push(await join(alice, name, {}, extra));
    const all = [alice, ...others];
    const status = async (m: Member) => (await m.local.request<Row>("status")).greeting as Row;
    const listening = async () => (await Promise.all(all.map(status))).filter((g) => g.listening).length;
    await waitFor(async () => (await listening()) === 2);
    // Someone who left the relays volunteers: they are back, and one of the others goes.
    const states = await Promise.all(all.map(status));
    const p = all[states.findIndex((g) => !g.listening)]!;
    expect((await p.local.request<Row>("activity")).relays_up).toBeNull(); // no relay needed is not no relay reachable
    expect(await p.local.request("greeter", { on: true })).toMatchObject({ volunteer: true });
    expect(await status(p)).toMatchObject({ listening: true, greeter: true, volunteer: true, volunteers: [p.name] });
    await waitFor(async () => (await listening()) === 2);
    await p.restart();
    await waitFor(async () => (await listening()) === 2 && (await Promise.all(all.map(status))).every((g) => g.volunteers.includes(p.name) && g.greeters.includes(p.name)));
    // An invite made by someone who isn't at the relays still works, and the newcomer is linked to everyone.
    await alice.call("add_claim", { text: "Before eve" });
    const eve = await join(alice, "eve", {}, extra);
    await waitFor(async () => (await eve.local.request<Row>("status")).links.filter((l: Row) => l.state === "active").length === 4);
    await waitFor(has(p, "Before eve"));
    await eve.call("add_claim", { text: "From eve" });
    for (const m of all) await waitFor(has(m, "From eve"));
    [eve, ...all].forEach((m) => m.stop());
  }, 60_000);

  it("a browser tab can't volunteer to greet", async () => {
    const alice = await member("alice", `team${++n}`, tempDir(), { tab: true });
    await expect(alice.local.request("greeter", { on: true })).rejects.toThrow(/browser tab/);
    expect((await alice.local.request<Row>("status")).greeting).toMatchObject({ volunteer: false, can_volunteer: false });
  });
});
