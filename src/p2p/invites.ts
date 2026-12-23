// The invite desk: answers join codes. It runs on the machine that made the
// codes (an admin's), while that machine is sharing; a code whose maker is
// offline waits until it's back.
//
// One signalling room per live invite; the room an offer arrives on says
// which invite (and so which secret) the newcomer must prove. A newcomer's
// first frames, in order:
//   desk → {t:"challenge", v:3, nonce, host, kex}
//   them → {t:"auth", v:3, proof, name, key, sig, pq, pqsig, about, kex}   proof = HMAC(invite secret); sig (Ed25519) and pqsig (ML-DSA-87, with the key `pq`) are over the nonce, both DTLS fingerprints and the key exchange
//   desk → {t:"sealed", ...welcome} | {t:"denied", reason}
// The welcome carries the graph (id, name, group secret) and its whole change
// log, so the newcomer has a full copy from the start and can join the mesh.
// It is sealed with keys from a post-quantum key exchange (X25519 and
// ML-KEM-1024: the challenge offers, the auth answers) and the code's secret,
// so a recording of the join can't be opened later (src/p2p/pq.ts).
// The newcomer answers {t:"thanks"} once it has it, and the connection closes.

import { randomBytes } from "node:crypto";
import nodeDataChannel, { type PeerConnection } from "./rtc.js";
import { NAME_RE, verifyPqSignature, verifySignature } from "../core/identity.js";
import { cleanAbout } from "../core/members.js";
import { SYNC_PROTOCOL } from "../core/versions.js";
import { inviteLink, isLive, type Invite, type InviteStore } from "../host/state.js";
import { FramedChannel } from "./channel.js";
import { prepareIce, rtcConfig, wantsRelay, type IceSource } from "./ice.js";
import { b64u, checkProof, dtlsFingerprint } from "./link.js";
import { Kex, bind, isReply, sessionKeys, type Sealer } from "./pq.js";
import type { SignalFactory, Signaller } from "./signal.js";

const MAX_AT_ONCE = 20;
const PROVE_WITHIN_MS = 15_000;

export interface Newcomer {
  key: string;
  /** Their ML-DSA-87 public key: they signed the handshake with it. */
  pq: string;
  name: string;
  about?: Record<string, string>;
  invite: Invite;
}

export type Admission = { welcome: Record<string, unknown> } | { deny: string };

interface DeskOptions {
  hostName(): string;
  invites: InviteStore;
  signal: SignalFactory;
  /** Read for each newcomer. */
  ice: IceSource;
  /** Decides on someone who proved a live code: let them in (and what to send them), or not. */
  admit(n: Newcomer): Promise<Admission>;
  /**
   * Someone used a live code and the two descriptions were swapped through the
   * relays, but the connection never opened: the networks are in the way. They
   * were told the same on their side.
   */
  onBlocked?(invite: Invite): void;
  log?(msg: string): void;
}

interface Pending {
  id: string;
  from: string;
  invite: string;
  pc: PeerConnection;
  ch?: FramedChannel;
  answer?: { sdp: string; sdpType: string };
  done: boolean;
  /** The connection's keys, once the newcomer answered the key exchange. */
  sealer?: Sealer;
}

export class InviteDesk {
  private pending = new Map<string, Pending>();
  private rooms = new Map<string, Signaller>();
  private sweep: NodeJS.Timeout;
  private stopped = false;

  constructor(private o: DeskOptions) {
    for (const inv of o.invites.live()) this.listen(inv);
    this.sweep = setInterval(() => this.closeDead(), 60_000);
    this.sweep.unref();
  }

  /** Makes a new invite and starts listening for it. */
  invite(opts: { label?: string; role?: Invite["role"]; hours?: number } = {}): Invite {
    const inv = this.o.invites.create(opts);
    this.listen(inv);
    this.o.log?.(`new invite ${inv.id}${inv.label ? ` (${inv.label})` : ""}`);
    return inv;
  }

  /** Cancels an invite: its code stops working. */
  revoke(id: string, reason = "The host cancelled this join code."): boolean {
    const inv = this.o.invites.revoke(id, reason);
    for (const p of this.pending.values()) if (p.invite === id) this.drop(p, reason);
    this.unlisten(id);
    return Boolean(inv);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.sweep);
    for (const p of this.pending.values()) this.drop(p, "The host stopped sharing.");
    for (const id of [...this.rooms.keys()]) this.unlisten(id);
  }

  private listen(inv: Invite): void {
    if (this.rooms.has(inv.id) || this.stopped) return;
    this.rooms.set(inv.id, this.o.signal(inviteLink(inv), (m) => void this.onSignal(inv.id, m)));
  }

  private unlisten(id: string): void {
    this.rooms.get(id)?.close();
    this.rooms.delete(id);
  }

  private closeDead(): void {
    for (const id of this.rooms.keys()) {
      const inv = this.o.invites.get(id);
      if (!inv || !isLive(inv)) this.unlisten(id);
    }
  }

  private async onSignal(invite: string, m: any): Promise<void> {
    if (this.stopped || m?.type !== "offer" || typeof m.from !== "string" || typeof m.sdp !== "string") return;
    const signaller = this.rooms.get(invite);
    const inv = this.o.invites.get(invite);
    if (!signaller || !inv || !isLive(inv)) return this.unlisten(invite);
    const id = `${invite}:${m.from}`;
    const existing = this.pending.get(id);
    if (existing) {
      if (existing.answer) await signaller.send({ type: "answer", to: m.from, ...existing.answer });
      return;
    }
    if (this.pending.size >= MAX_AT_ONCE) return;
    await prepareIce(this.o.ice);
    if (this.stopped || this.pending.has(id)) return;
    const pc = new nodeDataChannel.PeerConnection(`vine-desk-${m.from}`, rtcConfig(this.o.ice));
    const p: Pending = { id, from: m.from, invite, pc, done: false };
    this.pending.set(id, p);
    pc.onStateChange((s) => {
      // Answered, and then no channel: not a relay problem or a wrong code, the route between the two.
      if (s === "failed" && p.answer && !p.ch && this.pending.get(id) === p) {
        this.o.log?.(`someone used invite ${invite}, but no direct or relayed route to them worked`);
        this.o.onBlocked?.(inv);
      }
      if (s === "failed" || s === "closed" || s === "disconnected") this.forget(p);
    });
    pc.onDataChannel((dc) => this.onChannel(p, new FramedChannel(dc)));
    setTimeout(() => this.pending.get(id) === p && this.drop(p, "Took too long to connect."), PROVE_WITHIN_MS + 30_000).unref();
    try {
      pc.setRemoteDescription(m.sdp, m.sdpType);
      const local = await gathered(pc, { relay: wantsRelay(this.o.ice) });
      p.answer = { sdp: local.sdp, sdpType: local.type };
      await signaller.send({ type: "answer", to: m.from, ...p.answer });
    } catch (e) {
      this.o.log?.(`offer from ${m.from} failed: ${(e as Error).message}`);
      this.forget(p);
    }
  }

  private onChannel(p: Pending, ch: FramedChannel): void {
    p.ch = ch;
    const nonce = b64u(randomBytes(16));
    const kx = new Kex();
    ch.onClose(() => this.forget(p));
    ch.onMessage(async (m: any) => {
      if (p.done) {
        if (m?.t === "thanks" || m?.t === "sealed") this.drop(p, "", false); // they have the log: close
        return;
      }
      p.done = true;
      const inv = this.o.invites.get(p.invite);
      if (!inv || !isLive(inv)) return this.drop(p, "This join code no longer works. Ask for a new one.");
      const secret = inviteLink(inv).secret;
      const kex = m?.t === "auth" && isReply(m.kex) ? bind(kx.offer, m.kex) : "";
      // An older vine's proof is made another way and fails here: it is told to update, as is a newer one.
      if (m?.t !== "auth" || !checkProof(secret, nonce, `${p.from}:${kex}`, m.proof)) {
        if (m?.t === "auth" && typeof m.v === "number" && m.v !== SYNC_PROTOCOL) return this.drop(p, this.otherVersion(m.v));
        return this.drop(p, "Wrong or missing join code secret.");
      }
      if (m.v !== SYNC_PROTOCOL) return this.drop(p, this.otherVersion(m.v));
      if (!kex) return this.drop(p, "The key exchange failed.");
      const fp = fingerprints(p.pc);
      // The newcomer signs its own fingerprint, then ours: the same two this side sees, the other way round.
      const idText = fp ? `vine-id-v3:${nonce}:${p.from}:${fp.theirs}:${fp.mine}:${kex}` : "";
      if (!fp || typeof m.key !== "string" || !verifySignature(m.key, idText, m.sig)) return this.drop(p, "Identity signature did not verify.");
      // The key the graph will hold their changes to: they must hold its secret half.
      if (!verifyPqSignature(m.pq, idText, m.pqsig)) return this.drop(p, "Post-quantum identity signature did not verify.");
      try {
        p.sealer = sessionKeys({ secrets: [kx.dh(m.kex.x), kx.decapsulate(m.kex.c)], psk: secret, transcript: bind("join", nonce, p.from, kex), me: "desk", them: "newcomer" });
      } catch {
        return this.drop(p, "The key exchange failed.");
      }
      if (typeof m.name !== "string" || !NAME_RE.test(m.name)) return this.drop(p, "Names are 1–40 letters, digits, spaces, dots, dashes or underscores.");
      let out: Admission;
      try {
        out = await this.o.admit({ key: m.key, pq: m.pq, name: m.name, about: cleanAbout(m.about), invite: inv });
      } catch (e) {
        out = { deny: (e as Error).message };
      }
      if ("deny" in out) return this.drop(p, out.deny);
      this.send(p, p.sealer.seal({ t: "welcome", host: this.o.hostName(), ...out.welcome }));
      setTimeout(() => this.drop(p, "", false), 60_000).unref();
    });
    const greet = () => this.send(p, { t: "challenge", v: SYNC_PROTOCOL, nonce, host: this.o.hostName(), kex: kx.offer });
    if (ch.dc.isOpen()) greet();
    else ch.dc.onOpen(greet);
  }

  private otherVersion(v: unknown): string {
    return typeof v === "number" && v > SYNC_PROTOCOL
      ? "Your vine is newer than the one that made this code. Ask the person who invited you to update theirs and send a new code."
      : "Your vine is older than the one that made this code. Update it, then use the code again.";
  }

  private send(p: Pending, m: Record<string, unknown>) {
    try {
      p.ch?.send(m);
    } catch {
      this.forget(p);
    }
  }

  private drop(p: Pending, reason: string, deny = true): void {
    if (deny && reason) this.send(p, { t: "denied", reason });
    setTimeout(() => {
      try {
        p.pc.close();
      } catch {
        // already closed
      }
    }, 300).unref();
    this.forget(p);
  }

  private forget(p: Pending): void {
    if (this.pending.get(p.id) === p) this.pending.delete(p.id);
  }
}

/** Both ends' DTLS fingerprints, once the two descriptions are set: what a handshake signs to tie itself to this connection. */
export function fingerprints(pc: PeerConnection): { mine: string; theirs: string } | undefined {
  const mine = dtlsFingerprint(pc.localDescription()?.sdp);
  const theirs = dtlsFingerprint(pc.remoteDescription()?.sdp);
  return mine && theirs ? { mine, theirs } : undefined;
}

/** How long a link waits for its addresses. Exported for tests. */
export const GATHER_QUIET_MS = 1500;
export const GATHER_CAP_MS = 8000;
/**
 * How long it waits for more once a relay address is in. STUN and TURN servers
 * are asked at the same moment, and a relay address takes at least two round
 * trips to STUN's one: a public address that isn't in by now is likely not
 * coming (UDP is blocked), and the relay gets through without it.
 */
export const GATHER_RELAYED_MS = 500;

/**
 * The local description, once the addresses worth sending are in it. That is
 * not always when gathering completes: with several TURN servers set, one that
 * doesn't answer keeps gathering open for 20 s or more after the others have
 * lent an address, and the person joining gives up at 30 s. So this also
 * settles when no new address has come for a moment (with `relay`, only once a
 * relay address is in, and then after `relayedMs`), and after `capMs` whatever
 * has come.
 */
export function gathered(pc: PeerConnection, o: { relay?: boolean; quietMs?: number; relayedMs?: number; capMs?: number } = {}): Promise<{ sdp: string; type: string }> {
  const quietMs = o.relay ? (o.relayedMs ?? GATHER_RELAYED_MS) : (o.quietMs ?? GATHER_QUIET_MS);
  return new Promise((resolve, reject) => {
    let over = false;
    let relay = false;
    let quiet: NodeJS.Timeout | undefined;
    const done = () => {
      if (over) return;
      over = true;
      clearTimeout(quiet);
      clearTimeout(cap);
      const d = pc.localDescription();
      if (d) resolve(d as { sdp: string; type: string });
      else reject(new Error("no local description"));
    };
    const cap = setTimeout(done, o.capMs ?? GATHER_CAP_MS);
    cap.unref();
    if (pc.gatheringState() === "complete") return done();
    pc.onGatheringStateChange((s) => s === "complete" && done());
    pc.onLocalCandidate((candidate) => {
      if (/ typ relay\b/.test(candidate)) relay = true;
      if (o.relay && !relay) return; // the relay's address is the one that gets through: wait for it, up to the cap
      clearTimeout(quiet);
      quiet = setTimeout(done, quietMs);
      quiet.unref();
    });
  });
}
