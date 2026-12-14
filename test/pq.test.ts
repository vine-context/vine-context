// The post-quantum layer inside links (src/p2p/pq.ts): the key exchange
// agrees, sealed frames open only once and in order, and on a real link and a
// real join nothing but the two handshake frames travels unsealed.

import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Change } from "../src/core/changes.js";
import { loadIdentity, type Identity } from "../src/core/identity.js";
import { InviteStore, inviteLink } from "../src/host/state.js";
import { FramedChannel } from "../src/p2p/channel.js";
import { InviteDesk } from "../src/p2p/invites.js";
import { joinWithCode } from "../src/p2p/join.js";
import { Mesh, groupLink } from "../src/p2p/mesh.js";
import { Kex, bind, encapsulate, isOffer, isReply, reply, sessionKeys } from "../src/p2p/pq.js";
import { memorySignaller } from "../src/p2p/signal.js";
import { tempDir } from "./helpers.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.splice(0).forEach((f) => f());
  vi.restoreAllMocks();
});

const waitFor = async (cond: () => boolean, ms = 20_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 50));
  }
};

const psk = Buffer.alloc(32, 9);

/** Two linked sealers, as a mesh link's two ends make them. */
function pair() {
  const [a, b] = [new Kex(), new Kex()];
  const toB = encapsulate(b.offer);
  const toA = encapsulate(a.offer);
  const t = bind("test", a.offer, b.offer, toB.c, toA.c);
  const sa = sessionKeys({ secrets: [a.dh(b.offer.x), toB.ss, a.decapsulate(toA.c)], psk, transcript: t, me: "a", them: "b" });
  const sb = sessionKeys({ secrets: [b.dh(a.offer.x), b.decapsulate(toB.c), toA.ss], psk, transcript: t, me: "b", them: "a" });
  return { sa, sb };
}

describe("the key exchange", () => {
  it("gives both sides the same secrets", () => {
    const [a, b] = [new Kex(), new Kex()];
    expect(a.dh(b.offer.x).equals(b.dh(a.offer.x))).toBe(true);
    const { c, ss } = encapsulate(b.offer);
    expect(b.decapsulate(c).equals(ss)).toBe(true);
    const r = reply(a.offer);
    expect(a.dh(r.reply.x).equals(r.dh)).toBe(true);
    expect(a.decapsulate(r.reply.c).equals(r.ss)).toBe(true);
  });

  it("checks the shape of offers and replies", () => {
    const k = new Kex();
    expect(isOffer(k.offer)).toBe(true);
    expect(isOffer({ ...k.offer, alg: "x25519" })).toBe(false);
    expect(isOffer({ ...k.offer, k: k.offer.k.slice(0, 40) })).toBe(false);
    expect(isReply(reply(k.offer).reply)).toBe(true);
    expect(isReply({ x: k.offer.x, c: "AAAA" })).toBe(false);
  });

  it("refuses an all-zero X25519 key", () => {
    expect(() => new Kex().dh(Buffer.alloc(32).toString("base64url"))).toThrow();
  });
});

describe("sealed frames", () => {
  it("open on the other side, both ways", () => {
    const { sa, sb } = pair();
    expect(sb.open(sa.seal({ t: "have", have: { x: 1 } }))).toEqual({ t: "have", have: { x: 1 } });
    expect(sa.open(sb.seal({ t: "pong" }))).toEqual({ t: "pong" });
    expect(sb.open(sa.seal({ t: "ping" }))).toEqual({ t: "ping" });
  });

  it("don't show what they carry", () => {
    const { sa } = pair();
    expect(JSON.stringify(sa.seal({ t: "secret", secret: "the-group-secret" }))).not.toContain("group-secret");
  });

  it("are refused when replayed, reordered, changed, or sealed with other keys", () => {
    const { sa, sb } = pair();
    const f0 = sa.seal({ t: "ping" });
    const f1 = sa.seal({ t: "pong" });
    expect(() => sb.open(f1)).toThrow(/order/);
    sb.open(f0);
    expect(() => sb.open(f0)).toThrow(/order/);
    // Change the first character: it always carries six bits of the first byte. (Rewriting the
    // last two left the frame unchanged when they were already "BA", about one run in 64.)
    const bent = { ...f1, d: (f1.d[0] === "A" ? "B" : "A") + f1.d.slice(1) };
    expect(() => sb.open(bent)).toThrow();
    sb.open(f1);
    const other = pair();
    expect(() => sb.open({ ...other.sa.seal({ t: "x" }), n: 2 })).toThrow();
  });

  it("don't open with keys from another shared secret", () => {
    const [a, b] = [new Kex(), new Kex()];
    const { c, ss } = encapsulate(b.offer);
    const mine = sessionKeys({ secrets: [a.dh(b.offer.x), ss], psk, transcript: "t", me: "a", them: "b" });
    const theirs = sessionKeys({ secrets: [b.dh(a.offer.x), b.decapsulate(c)], psk: Buffer.alloc(32, 1), transcript: "t", me: "b", them: "a" });
    expect(() => theirs.open(mine.seal({ t: "ping" }))).toThrow();
  });
});

/** Every frame sent over any link in this process, as it went onto the wire. */
function tapFrames(): string[] {
  const wire: string[] = [];
  const send = FramedChannel.prototype.send;
  vi.spyOn(FramedChannel.prototype, "send").mockImplementation(function (this: FramedChannel, m: any) {
    wire.push(JSON.stringify(m));
    return send.call(this, m);
  });
  return wire;
}

const graphId = "g-pq";

describe("a mesh link", () => {
  it("sends nothing but its handshake unsealed, and still syncs", async () => {
    const wire = tapFrames();
    const signal = memorySignaller(new EventEmitter());
    const group = groupLink(graphId, Buffer.alloc(32, 3));
    const [a, b] = [loadIdentity(tempDir(), "ana"), loadIdentity(tempDir(), "ben")];
    const members = new Set([a.publicKey, b.publicKey]);
    const change = { id: "c1", author: a.publicKey, body: { text: "MEET-AT-THE-OLD-MILL" } } as unknown as Change;
    const got: Change[] = [];
    const make = (id: Identity, mine: Change[]) => {
      const m = new Mesh({
        group,
        graphId,
        identity: id,
        signal,
        ice: [],
        isMember: (k) => members.has(k),
        pqKeys: () => [],
        myJoin: () => undefined,
        have: () => ({}),
        missing: () => mine,
        receive: async (cs) => (got.push(...cs), []),
        helloMs: 300,
        pingMs: 200,
      });
      cleanup.push(() => m.stop());
      return m;
    };
    const ma = make(a, [change]);
    const mb = make(b, []);
    await waitFor(() => ma.isOnline(b.publicKey) && mb.isOnline(a.publicKey) && got.length > 0);
    await new Promise((r) => setTimeout(r, 500)); // a few pings too
    expect(got[0]).toMatchObject({ id: "c1" });
    const kinds = wire.map((w) => JSON.parse(w).t);
    expect(new Set(kinds)).toEqual(new Set(["hi", "prove", "sealed"]));
    expect(wire.some((w) => w.includes("MEET-AT-THE-OLD-MILL"))).toBe(false);
    const hi = JSON.parse(wire.find((w) => JSON.parse(w).t === "hi")!);
    expect(hi.kex.alg).toBe("x25519+mlkem1024");
  });
});

describe("a join", () => {
  it("seals the welcome, which carries the group secret and the log", async () => {
    const wire = tapFrames();
    const signal = memorySignaller(new EventEmitter());
    const desk = new InviteDesk({
      hostName: () => "ana",
      invites: new InviteStore(tempDir()),
      signal,
      ice: [],
      admit: async () => ({ welcome: { graph: { id: graphId, name: "pq", secret: "GROUP-SECRET-XYZ" }, role: "member", changes: [] } }),
    });
    cleanup.push(() => desk.stop());
    const inv = desk.invite({ label: "for sam" });
    const welcome = await joinWithCode(inviteLink(inv), loadIdentity(tempDir(), "sam"), { signal, ice: [], timeoutMs: 30_000 });
    expect(welcome.graph.secret).toBe("GROUP-SECRET-XYZ");
    expect(wire.some((w) => w.includes("GROUP-SECRET-XYZ"))).toBe(false);
    expect(wire.map((w) => JSON.parse(w).t)).toEqual(expect.arrayContaining(["challenge", "auth", "sealed"]));
  }, 60_000);
});
