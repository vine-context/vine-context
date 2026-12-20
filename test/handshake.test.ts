// The link handshake is tied to its connection. Someone who holds the group
// secret (a removed member still does, until it changes) can read the room,
// say hello in a member's name, and connect to two members at once, passing
// each one's frames to the other. Each member signs the DTLS fingerprints of
// the connection it is really on, so the passed-on proofs don't verify and no
// link is made.

import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import nodeDataChannel, { type DataChannel, type PeerConnection } from "../src/p2p/rtc.js";
import { afterEach, describe, expect, it } from "vitest";
import { loadIdentity, type Identity } from "../src/core/identity.js";
import { gathered } from "../src/p2p/invites.js";
import { b64u } from "../src/p2p/link.js";
import { Mesh, groupLink } from "../src/p2p/mesh.js";
import { memorySignaller } from "../src/p2p/signal.js";
import { tempDir } from "./helpers.js";

const cleanup: (() => void)[] = [];
afterEach(() => cleanup.splice(0).forEach((f) => f()));

const waitFor = async (cond: () => boolean, ms = 20_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 50));
  }
};

const graphId = "g-handshake";
const group = groupLink(graphId, Buffer.alloc(32, 7));

function mesh(identity: Identity, members: Set<string>, signal: ReturnType<typeof memorySignaller>, said: string[]) {
  const m = new Mesh({
    group,
    graphId,
    identity,
    signal,
    ice: [],
    isMember: (k) => members.has(k),
    pqKeys: () => [],
    myJoin: () => undefined,
    have: () => ({}),
    missing: () => [],
    receive: async () => [],
    log: (line) => said.push(line),
    helloMs: 300,
  });
  cleanup.push(() => m.stop());
  return m;
}

describe("the link handshake", () => {
  it("links two members who reach each other directly", async () => {
    const signal = memorySignaller(new EventEmitter());
    const [a, b] = [loadIdentity(tempDir(), "ana"), loadIdentity(tempDir(), "ben")];
    const members = new Set([a.publicKey, b.publicKey]);
    const ma = mesh(a, members, signal, []);
    const mb = mesh(b, members, signal, []);
    await waitFor(() => ma.isOnline(b.publicKey) && mb.isOnline(a.publicKey));
  });

  it("doesn't link through someone in the middle who holds the group secret and passes the proofs along", async () => {
    // Ana and Ben are on different relays here, so they can't reach each other: the one in the middle is on both.
    const [busA, busB] = [memorySignaller(new EventEmitter()), memorySignaller(new EventEmitter())];
    const [a, b] = [loadIdentity(tempDir(), "ana"), loadIdentity(tempDir(), "ben")];
    const [small, great] = a.publicKey < b.publicKey ? [a, b] : [b, a];
    const members = new Set([a.publicKey, b.publicKey]);
    const said: string[] = [];
    const ms = mesh(small, members, busA, said);
    const mg = mesh(great, members, busB, said);

    // The one in the middle: a session on each side, each claiming to be the other member.
    const [toSmall, toGreat] = [b64u(randomBytes(6)), b64u(randomBytes(6))];
    const pcs: PeerConnection[] = [];
    cleanup.push(() => pcs.forEach((pc) => pc.close()));
    const passed: string[] = [];
    let chSmall: DataChannel | undefined;
    let chGreat: DataChannel | undefined;
    const pipe = () => {
      if (!chSmall || !chGreat) return;
      const [x, y] = [chSmall, chGreat];
      const pass = (from: DataChannel, to: DataChannel) =>
        from.onMessage((raw) => {
          const t = JSON.parse(String(raw)).t;
          const go = () => (passed.push(t), to.sendMessage(String(raw)));
          if (to.isOpen()) go();
          else to.onOpen(go);
        });
      pass(x, y);
      pass(y, x);
    };

    // To the member with the smaller key (who makes offers): a hello in the other's name, then an answer.
    let answeredSmall = false;
    const sideSmall = busA(group, async (m) => {
      if (m.type !== "offer" || m.to !== toSmall || answeredSmall) return;
      answeredSmall = true;
      const pc = new nodeDataChannel.PeerConnection("middle-small", { iceServers: [] });
      pcs.push(pc);
      pc.onDataChannel((dc) => ((chSmall = dc), pipe()));
      pc.setRemoteDescription(m.sdp, m.sdpType);
      const local = await gathered(pc);
      await sideSmall.send({ type: "answer", from: toSmall, to: m.from, sdp: local.sdp, sdpType: local.type });
    });
    cleanup.push(() => sideSmall.close());
    await sideSmall.send({ type: "hello", from: toSmall, key: great.publicKey });

    // To the member with the greater key (who answers): an offer in the other's name.
    const pcGreat = new nodeDataChannel.PeerConnection("middle-great", { iceServers: [] });
    pcs.push(pcGreat);
    chGreat = pcGreat.createDataChannel("vine-mesh");
    const offer = await gathered(pcGreat);
    let greatSession: string | undefined;
    const sideGreat = busB(group, (m) => {
      if (m.type === "hello" && m.key === great.publicKey) greatSession ??= m.from;
      if (m.type === "answer" && m.to === toGreat && pcGreat.signalingState() !== "stable") pcGreat.setRemoteDescription(m.sdp, m.sdpType);
    });
    cleanup.push(() => sideGreat.close());
    await waitFor(() => greatSession !== undefined); // its next hello says which session to offer to
    await sideGreat.send({ type: "offer", from: toGreat, to: greatSession, key: small.publicKey, sdp: offer.sdp, sdpType: offer.type });
    pipe();

    // Both members' greetings and proofs really were passed across, and refused.
    await waitFor(() => passed.filter((t) => t === "prove").length >= 2 && said.filter((l) => /proof did not verify/.test(l)).length >= 2);
    expect(passed.filter((t) => t === "hi").length).toBeGreaterThanOrEqual(2);
    expect(ms.isOnline(great.publicKey)).toBe(false);
    expect(mg.isOnline(small.publicKey)).toBe(false);
    expect(said.some((l) => /^linked with/.test(l))).toBe(false);
  });
});
