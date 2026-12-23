// Two machines must find each other promptly even when a first try goes wrong:
// a link that fails on one machine only (the connection itself may not tell the
// other), or a hello ignored because the log didn't name its sender yet.

import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it } from "vitest";
import { loadIdentity } from "../src/core/identity.js";
import { Mesh, groupLink, type MeshOptions } from "../src/p2p/mesh.js";
import { memorySignaller, type SignalFactory } from "../src/p2p/signal.js";
import { tempDir } from "./helpers.js";

type Signal = { type: string; from: string; to?: string; offer?: string };
/** The parts of a mesh these tests reach into. */
type Inside = { me: string; links: Map<string, { state: string }>; forget(l: unknown): void };
const inside = (m: Mesh) => m as unknown as Inside;

const running: Mesh[] = [];
afterEach(() => running.splice(0).forEach((m) => m.stop()));

/**
 * Two members in one room. The first makes the offers. `sent` sees each signal
 * once it is on its way; `lost` says which never arrive.
 */
function pair(o: { sent?: (m: Signal, meshes: Mesh[]) => void; lost?: (m: Signal) => boolean } & Partial<MeshOptions> = {}) {
  const { sent, lost, ...options } = o;
  const base = memorySignaller(new EventEmitter());
  const group = groupLink("g", randomBytes(32));
  const signals: Signal[] = [];
  const meshes: Mesh[] = [];
  const signal: SignalFactory = (link, onMessage) => {
    const s = base(link, onMessage);
    return {
      ...s,
      send: async (m) => {
        const msg = m as Signal;
        signals.push(msg);
        if (lost?.(msg)) return true;
        const ok = await s.send(m);
        sent?.(msg, meshes);
        return ok;
      },
    };
  };
  const ids = ["one", "two"].map((name) => loadIdentity(tempDir(), name)).sort((a, b) => (a.publicKey < b.publicKey ? -1 : 1));
  for (const identity of ids)
    meshes.push(new Mesh({ group, graphId: "g", identity, signal, ice: [], isMember: () => true, pqKeys: () => [], myJoin: () => undefined, have: () => ({}), missing: () => [], receive: async () => [], ...options }));
  running.push(...meshes);
  return { offerer: meshes[0]!, answerer: meshes[1]!, signals, room: base(group, () => undefined) };
}

const linked = (...meshes: Mesh[]) => meshes.every((m) => m.online().some((l) => l.state === "active"));
const waitFor = async (cond: () => boolean, ms: number) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe("a machine that stalls", () => {
  it("doesn't take its own pause for the other side's silence", async () => {
    const said: string[] = [];
    const { offerer, answerer } = pair({ pingMs: 100, log: (m) => said.push(m) });
    await waitFor(() => linked(offerer, answerer), 10_000);
    // Longer than a link may be silent: what arrived meanwhile is still waiting to be read when the timers fire.
    for (let i = 0; i < 3; i++) {
      const until = Date.now() + 500;
      while (Date.now() < until);
      await new Promise((r) => setTimeout(r, 50));
    }
    await new Promise((r) => setTimeout(r, 3500));
    expect(said.filter((m) => /^(no word|closing)/.test(m))).toEqual([]);
    expect(linked(offerer, answerer)).toBe(true);
  });
});

describe("a member heard of late", () => {
  it("is linked soon after the log names them, when their first hellos were ignored as a stranger's", async () => {
    // Until it knows the other one, the side that makes the offers ignores them. They answer its first hello, and
    // must answer the next too, though it comes right after.
    let known = false;
    const { offerer, answerer, signals } = pair({ isMember: () => known });
    // The answering side has known all along.
    (answerer as unknown as { o: MeshOptions }).o.isMember = () => true;
    await waitFor(() => signals.some((m) => m.type === "hello" && m.to), 1000);
    await new Promise((r) => setTimeout(r, 50));
    known = true;
    offerer.nudge();
    await waitFor(() => linked(offerer, answerer), 10_000);
  });
});

describe("a link that fails on one side only", () => {
  // Well under the 20 seconds a machine waits on a link being set up before it answers another hello.
  const SOON = 10_000;

  for (const side of ["answering", "offering"] as const)
    it(`is set up again soon when the ${side} side's end fails`, async () => {
      let failed = false;
      const { offerer, answerer } = pair({
        sent: (m, meshes) => {
          if (m.type !== "answer" || failed) return;
          failed = true;
          const mesh = inside(meshes[side === "answering" ? 1 : 0]!);
          mesh.forget(mesh.links.get(side === "answering" ? m.to! : m.from));
        },
      });
      await waitFor(() => linked(offerer, answerer), SOON);
      expect(failed).toBe(true);
    });

  it("answers a new offer afresh, not with its answer to the earlier one, when it never heard that the other side gave up", async () => {
    let failed = false;
    const { offerer, answerer, signals } = pair({
      helloMs: 300,
      lost: (m) => m.type === "gone",
      sent: (m, meshes) => {
        if (m.type !== "answer" || failed) return;
        failed = true;
        const mesh = inside(meshes[0]!);
        mesh.forget(mesh.links.get(m.from));
      },
    });
    await waitFor(() => linked(offerer, answerer), SOON);
    const answers = signals.filter((m) => m.type === "answer");
    expect(new Set(answers.map((m) => m.offer)).size).toBe(2);
  });

  it("is set up again soon when one side had already counted it as proven", async () => {
    const { offerer, answerer, signals } = pair();
    await waitFor(() => linked(offerer, answerer), SOON);
    // The answering side loses its end, and nothing of that travels over the connection.
    const mesh = inside(answerer);
    const [l] = [...mesh.links.values()] as unknown as { pc: { close(): void }; ch?: unknown }[];
    l!.pc.close = () => undefined;
    l!.ch = undefined;
    mesh.forget(l);
    await waitFor(() => signals.filter((m) => m.type === "offer").length > 1 && linked(offerer, answerer), SOON);
  });

  it("keeps a proven link whoever says it is gone", async () => {
    const { offerer, answerer, signals, room } = pair();
    await waitFor(() => linked(offerer, answerer), SOON);
    const offer = signals.find((m) => m.type === "offer")!;
    // Anyone holding the group secret can send this in either member's name.
    await room.send({ type: "gone", from: offer.to, to: offer.from, offer: offer.offer });
    await room.send({ type: "gone", from: offer.from, to: offer.to, offer: offer.offer });
    await new Promise((r) => setTimeout(r, 3500)); // longer than it is given to answer
    expect(linked(offerer, answerer)).toBe(true);
    expect([...inside(offerer).links.values(), ...inside(answerer).links.values()].map((l) => l.state)).toEqual(["active", "active"]);
    expect(signals.filter((m) => m.type === "offer")).toHaveLength(1);
  });
});
