// The mesh: every online member of a graph connected to every other, keeping
// each other's change logs in step.
//
// Members meet in the group's signalling room (named and sealed with the
// group secret, which only members hold) and set up WebRTC links with each
// other. Of two members, the one with the smaller key makes the offer.
//
// A link's first frames, both ways:
//   {t:"hi", v:3, key, pq, nonce, kex}
//   {t:"prove", sig, pqsig, proof, c, joined?}
// pqsig is the same signature made with the member's ML-DSA-87 key (`pq`),
// which must be the one the graph holds for them once it holds one: a forged
// Ed25519 signature alone doesn't link.
// sig is Ed25519 over the other's nonce, both ends' DTLS certificate
// fingerprints and the key exchange below, so it only counts on this
// connection: someone holding the group secret who sits between two members
// and passes their frames along can't make either side's proof verify. proof
// is an HMAC with the room's secret over the same. `joined` may carry the
// prover's add_member change, for a member who sees them before their
// add_member reached it. Only current members are accepted.
//
// `kex` is a post-quantum key exchange (src/p2p/pq.ts): each side offers an
// X25519 key and an ML-KEM-1024 key, and `c` in its proof encapsulates a
// secret to the other's. Every frame after the proofs travels sealed with keys
// made from both exchanges and the room's secret ({t:"sealed"}), so a recording
// of the link stays unreadable even to someone who can later break DTLS.
//
// Then both send {t:"have"} (one number per author), each sends what
// the other lacks ({t:"changes"}), and from then on new changes are forwarded
// as they come. Links are pinged; one that goes quiet is dropped and set up
// again.
//
// When someone is removed the group secret changes (src/host/host.ts). The new
// one travels over proven links as {t:"secret"}, answered by {t:"secret_ok"}.
// A machine also stays in the rooms of earlier secrets for a while, so a
// member who was away when it changed can still be found and given the new one.
//
// Someone removed while they weren't linked is told when they turn up in one
// of those rooms: they prove their key as a member does, are sent the removal
// and nothing else, and the link is closed. An admin's machine that knows of
// someone still to be told stays in the room for them, without saying hello.

import { createHmac, randomBytes } from "node:crypto";
import nodeDataChannel, { type PeerConnection } from "./rtc.js";
import type { Change, Have } from "../core/changes.js";
import { fingerprint, isPqKey, verifyPqSignature, verifySignature, type Identity } from "../core/identity.js";
import { SYNC_PROTOCOL } from "../core/versions.js";
import { FramedChannel } from "./channel.js";
import { prepareIce, rtcConfig, wantsRelay, type IceSource } from "./ice.js";
import { fingerprints, gathered } from "./invites.js";
import { b64u, checkProof, proof, type Link } from "./link.js";
import { Kex, bind, encapsulate, isOffer, sessionKeys, type KexOffer, type Sealer } from "./pq.js";
import type { SignalFactory, Signaller } from "./signal.js";

/** Up to 20 members: at most 19 links each. A little room for reconnects. */
const MAX_LINKS = 30;
const BATCH = 400;

/** How long a member seen running an older vine is left alone before trying again. */
const OUTDATED_MS = 10 * 60_000;
/** Links to one member at a time: the one in use, and one being set up to replace it. */
const LINKS_PER_KEY = 2;
/** The least time between two tries at telling someone they were removed. */
const TELL_AGAIN_MS = 60_000;
/** The least time between two answers to one session's hellos. */
const HELLO_REPLY_MS = 5000;
/** How long a proven link has to answer once it has gone silent, or its other end is said to be gone. */
const PROBE_MS = 3000;

/** The room of an earlier secret. `quiet`: only listened in, for someone to be told they were removed; no hellos are sent there but in answer. */
export type EarlierRoom = Link & { quiet?: boolean };

export interface MeshOptions {
  /** The room of the group secret in use. */
  group: Link;
  /** Rooms of earlier secrets, still listened in for members who haven't got the new one. */
  previous?: EarlierRoom[];
  graphId: string;
  identity: Identity;
  signal: SignalFactory;
  /** Read for each new link. */
  ice: IceSource;
  /** Is this key a current member? */
  isMember(key: string): boolean;
  /** The ML-DSA-87 keys the graph holds for a member: none if they haven't registered one yet. */
  pqKeys(key: string): string[];
  /** This machine's add_member change, if it has one, to show members who haven't seen it yet. */
  myJoin(): Change | undefined;
  have(): Have;
  missing(theirs: Have): Change[];
  /** Takes changes from a member; returns those that were new here (to forward). */
  receive(changes: Change[], from: string): Promise<Change[]>;
  onChange?(): void;
  /** The group secret to give this member over a proven link, if they may have it and it isn't the first. */
  secretFor?(key: string): string | undefined;
  /** A member sent a group secret. */
  onSecret?(secret: unknown, from: string): void;
  /** A member says it holds the secret with this hash. */
  onSecretOk?(commit: unknown, from: string): void;
  /** For someone removed who hasn't been told: the changes that tell them. They are let link for just that. */
  farewell?(key: string): Change[] | undefined;
  /** Someone removed has been sent their removal, and their machine answered after it. */
  onTold?(key: string): void;
  /** The removals known to have been heard by the one removed, by change id: passed to each member as they link. */
  told?(): string[];
  /** A member says these removals have been heard. */
  onToldBy?(removals: string[]): void;
  /** A link was proven. `current`: it was set up in the room of the secret in use, so they hold that secret. */
  onLinked?(key: string, current: boolean): void;
  /**
   * A member answered with another sync protocol: their vine needs updating,
   * or (`newer`) this one does. Called once per member.
   */
  onOutdated?(key: string, newer: boolean): void;
  /**
   * A member was found through the relays, but links to them keep failing to
   * connect (their network and this one won't allow a direct connection).
   * Called once each time a member becomes unreachable.
   */
  onUnreachable?(key: string): void;
  log?(m: string): void;
  /** Ping interval and the silence after which a link is dropped. */
  pingMs?: number;
  helloMs?: number;
  /** How long a link may take to connect before it's dropped (default 45 s). */
  connectMs?: number;
}

interface Room {
  link: Link;
  quiet: boolean;
  signaller: Signaller;
}

interface PeerLink {
  id: string;
  /** The room it was set up in: its secret is the one both sides prove. */
  room: Room;
  pc: PeerConnection;
  ch?: FramedChannel;
  key?: string;
  /** The other side's session id in the room. */
  them: string;
  state: "connecting" | "active";
  nonce: string;
  lastHeard: number;
  since: string;
  answer?: { sdp: string; sdpType: string };
  /** Names the offer this link was made from, so an answer or a "gone" meant for an earlier try isn't taken for this one. Older vines send none. */
  offerId?: string;
  initiator: boolean;
  /** Asked if it is still there (probe), and not yet answered. */
  probing?: boolean;
  /** It never found a route between the two machines (noteFailure). */
  failed?: boolean;
  /** Being dropped (its member was removed): told of the removal, then closed. Nothing else is sent. */
  leaving?: boolean;
  /** Set up only to tell someone they were removed: nothing they send is taken. */
  telling?: boolean;
  /** Sync frames that arrived before this side finished checking the link: handled once it has. */
  early: any[];
  /** This side's key exchange for the link. */
  kex: Kex;
  /** Theirs, from their hello. */
  theirOffer?: KexOffer;
  /** The ML-DSA-87 key they offered in their hello. */
  theirPq?: string;
  /** The secret this side encapsulated to their offer, and its ciphertext (sent in this side's proof). */
  mine?: { c: string; ss: Buffer };
  /** The link's keys, once their proof checked out: every later frame, both ways, is sealed with them. */
  sealer?: Sealer;
}

/** Failed attempts in a row before a member counts as unreachable. */
const UNREACHABLE_AFTER = 2;

/** A member found through the relays whose links never connect. */
interface Unreachable {
  key: string;
  fingerprint: string;
  attempts: number;
  /** When the first failed attempt in this run was. */
  since: string;
}

interface LinkInfo {
  key: string;
  fingerprint: string;
  state: "connecting" | "active";
  since: string;
  /** How the data travels once linked: straight between the two machines, or through a TURN server. */
  route?: "direct" | "relayed";
}

/** The route a connected link settled on, if the library can say. */
export function routeOf(pc: PeerConnection): "direct" | "relayed" | undefined {
  try {
    const pair = pc.getSelectedCandidatePair();
    if (!pair) return undefined;
    return [pair.local?.type, pair.remote?.type].some((t) => String(t).toLowerCase() === "relay") ? "relayed" : "direct";
  } catch {
    return undefined;
  }
}

export class Mesh {
  private me = b64u(randomBytes(6));
  /** The first is the room of the secret in use. */
  private rooms: Room[] = [];
  private outdated = new Map<string, number>();
  private links = new Map<string, PeerLink>();
  private timers: NodeJS.Timeout[] = [];
  private stopped = false;
  private lastHelloReply = new Map<string, number>();
  /** Sessions whose hello came too soon after the last answer: answered when it is time. */
  private owedHellos = new Set<string>();
  /** When each removed member was last tried to be told: a machine that can't take it in isn't told over and over. */
  private toldAt = new Map<string, number>();
  private failures = new Map<string, { attempts: number; since: string }>();

  constructor(private o: MeshOptions) {
    this.setGroup(o.group, o.previous ?? [], false);
    const pingMs = o.pingMs ?? 15_000;
    this.timers.push(setInterval(() => this.hello(), o.helloMs ?? 30_000));
    this.timers.push(setInterval(() => this.keepalive(pingMs), pingMs));
    for (const t of this.timers) t.unref();
    this.hello();
  }

  get myKey(): string {
    return this.o.identity.publicKey;
  }

  /** Members this machine has a link to. */
  online(): LinkInfo[] {
    return [...this.links.values()]
      .filter((l) => l.key && !l.telling)
      .map((l) => {
        const route = l.state === "active" ? routeOf(l.pc) : undefined;
        return { key: l.key!, fingerprint: fingerprint(l.key!), state: l.state, since: l.since, ...(route ? { route } : {}) };
      });
  }

  /** The signalling relays' states, for status. */
  relayStatus(): Record<string, string> {
    return this.rooms[0]?.signaller.status?.() ?? {};
  }

  /**
   * Moves to another group secret's room, staying in the rooms of the earlier
   * ones given. Links already proven carry on.
   */
  setGroup(current: Link, previous: EarlierRoom[], announce = true): void {
    if (this.stopped) return;
    const same = (a: Link, b: Link) => a.room === b.room && a.secret.equals(b.secret);
    const wanted: EarlierRoom[] = [current, ...previous.filter((p) => !same(p, current))];
    const next = wanted.map((link) => {
      const room = this.rooms.find((r) => same(r.link, link)) ?? this.open(link);
      room.quiet = link.quiet ?? false;
      return room;
    });
    for (const r of this.rooms) if (!next.includes(r)) r.signaller.close();
    this.rooms = next;
    if (announce) this.hello();
  }

  private open(link: Link): Room {
    const room: Room = { link, quiet: false, signaller: this.o.signal(link, (m) => void this.onSignal(m, room)) };
    return room;
  }

  /** Members last seen answering with another sync protocol than this vine's. */
  older(): string[] {
    const now = Date.now();
    return [...this.outdated.entries()].filter(([key, at]) => now - at < OUTDATED_MS && this.o.isMember(key) && !this.isOnline(key)).map(([key]) => key);
  }

  /** Gives the group secret to every linked member who may have it. */
  shareSecret(): void {
    for (const l of this.links.values()) if (l.state === "active") this.giveSecret(l);
  }

  private giveSecret(l: PeerLink) {
    const secret = l.key && !l.leaving ? this.o.secretFor?.(l.key) : undefined;
    if (secret) this.send(l, { t: "secret", secret });
  }

  /** Sends one frame to a linked member. */
  sendTo(key: string, frame: Record<string, unknown>): void {
    for (const l of this.links.values()) if (l.state === "active" && l.key === key) this.send(l, frame);
  }

  /** Members found through the relays whose links keep failing to connect, and who aren't linked now. */
  unreachable(): Unreachable[] {
    return [...this.failures.entries()]
      .filter(([key, f]) => f.attempts >= UNREACHABLE_AFTER && !this.isOnline(key) && this.o.isMember(key))
      .map(([key, f]) => ({ key, fingerprint: fingerprint(key), attempts: f.attempts, since: f.since }));
  }

  isOnline(key: string): boolean {
    return [...this.links.values()].some((l) => l.key === key && l.state === "active" && !l.telling);
  }

  /** Sends new changes to every linked member, except the one they came from. */
  broadcast(changes: Change[], exceptKey?: string): void {
    if (!changes.length) return;
    for (const l of this.links.values()) if (l.state === "active" && !l.leaving && l.key !== exceptKey) this.sendChanges(l, changes);
  }

  /** Says hello again now: after a new member is added, so links to them don't wait for the next round. */
  nudge(): void {
    this.hello();
  }

  /**
   * Drops links to a key (removed from the graph). `farewell` (the removal
   * itself) is sent first, so the removed machine learns it was removed.
   */
  drop(key: string, farewell: Change[] = [], reason = "removed"): void {
    for (const l of [...this.links.values()]) {
      if (l.key !== key) continue;
      if (l.state === "active" && farewell.length) {
        if (!l.leaving) this.sayFarewell(l, farewell, reason);
      } else this.close(l, reason);
    }
  }

  /** Sends someone their removal and closes the link a second later. The ping's answer shows they had it: frames arrive in order. */
  private sayFarewell(l: PeerLink, farewell: Change[], reason: string) {
    this.sendChanges(l, farewell);
    this.send(l, { t: "ping" });
    l.leaving = true;
    setTimeout(() => this.close(l, reason), 1000).unref();
  }

  /** Tells every linked member that these removals have been heard by the one removed. */
  shareTold(removals: string[]): void {
    for (const l of this.links.values()) if (l.state === "active" && !l.leaving) this.send(l, { t: "told", removals });
  }

  /** What to tell a removed member who turns up, unless it was just tried. */
  private farewellFor(key: string): Change[] | undefined {
    if (Date.now() - (this.toldAt.get(key) ?? 0) < TELL_AGAIN_MS) return undefined;
    return this.o.farewell?.(key);
  }

  /** May this key set up a link: as a member, or to be told it was removed? */
  private admits(key: string): boolean {
    return this.o.isMember(key) || this.farewellFor(key) !== undefined;
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    for (const l of [...this.links.values()]) this.close(l, "stopped");
    for (const r of this.rooms) r.signaller.close();
  }

  private log(m: string) {
    this.o.log?.(m);
  }

  /** Says hello in every room but the quiet ones, or to one session in the room it was heard in. */
  private hello(to?: string, room?: Room) {
    if (this.stopped) return;
    for (const r of room ? [room] : this.rooms.filter((r) => !r.quiet)) void r.signaller.send({ type: "hello", from: this.me, key: this.myKey, ...(to ? { to } : {}) });
  }

  private keepalive(pingMs: number) {
    const now = Date.now();
    for (const l of [...this.links.values()]) {
      if (l.state === "active" && !l.leaving && now - l.lastHeard > pingMs * 3) {
        // It may be this machine that paused, with their frames still waiting to be read: ask once more before letting go.
        const since = l.lastHeard;
        this.probe(l, () => {
          this.log(`no word from ${l.key ? fingerprint(l.key) : l.them} for ${Math.round((Date.now() - since) / 1000)}s; reconnecting`);
          this.close(l, "silent");
          this.hello();
        });
        continue;
      }
      if (l.state === "connecting" && now - l.lastHeard > (this.o.connectMs ?? 45_000)) {
        this.noteFailure(l);
        this.close(l, "took too long to connect");
        continue;
      }
      if (l.state === "active") this.send(l, { t: "ping" });
    }
  }

  /** Asks for a sign of life on a proven link, and calls `gone` if none comes in PROBE_MS. */
  private probe(l: PeerLink, gone: () => void) {
    if (l.probing) return;
    l.probing = true;
    const asked = Date.now();
    l.lastHeard = Math.min(l.lastHeard, asked - 1);
    this.send(l, { t: "ping" });
    setTimeout(() => {
      l.probing = false;
      if (this.links.get(l.id) === l && l.lastHeard < asked) gone();
    }, PROBE_MS).unref();
  }

  private linksTo(key: string): PeerLink[] {
    return [...this.links.values()].filter((l) => l.key === key);
  }

  /** A member whose vine was just seen to be older is left alone for a while. */
  private isOutdated(key: string): boolean {
    const at = this.outdated.get(key);
    if (at === undefined) return false;
    if (Date.now() - at < OUTDATED_MS) return true;
    this.outdated.delete(key);
    return false;
  }

  /**
   * Makes room for a new link to a member, when a hello or an offer comes from
   * a session of theirs this machine isn't linked to. A proven link is left
   * alone: hellos and offers aren't signed, so anyone holding the group secret
   * can send one in a member's name, and that must not cut the member off. If
   * they really did restart, the new link replaces the old one once it is
   * proven. False if there is no room for another.
   */
  private makeWayFor(key: string, from: string): boolean {
    for (const l of this.linksTo(key)) if (l.state === "connecting" && l.them !== from) this.close(l, "they reconnected");
    return this.linksTo(key).length < LINKS_PER_KEY;
  }

  private async onSignal(m: any, room: Room): Promise<void> {
    if (this.stopped || !m || typeof m.from !== "string" || m.from === this.me) return;
    if (m.to && m.to !== this.me) return;
    if (m.type === "hello") {
      if (typeof m.key !== "string" || m.key === this.myKey || !this.admits(m.key) || this.isOutdated(m.key)) return;
      // The same session, still linked or linking: nothing to do.
      const same = this.links.get(m.from);
      if (same && (same.state === "active" || Date.now() - same.lastHeard < 20_000)) return;
      if (same) this.close(same, "stale");
      if (!this.makeWayFor(m.key, m.from)) return;
      if (this.myKey < m.key) return this.offer(m.from, m.key, room);
      // They make the offer: make sure they've heard of us.
      return this.replyHello(m.from, room);
    }
    if (m.type === "offer" && typeof m.sdp === "string" && typeof m.key === "string") return this.answer(m, room);
    if (m.type === "answer" && typeof m.sdp === "string") {
      const l = this.links.get(m.from);
      if (!l || !l.initiator || l.answer || (m.offer !== undefined && m.offer !== l.offerId)) return;
      l.answer = { sdp: m.sdp, sdpType: m.sdpType };
      try {
        l.pc.setRemoteDescription(m.sdp, m.sdpType);
      } catch (e) {
        this.close(l, `bad answer: ${(e as Error).message}`);
      }
      return;
    }
    if (m.type === "gone" && typeof m.offer === "string") {
      // Their end of a link has ended. This end may never hear of it any other way: let go, so the two can try again.
      // Like hellos and offers this isn't signed, so a proven link isn't closed on its word, only asked if it is still there.
      const l = this.links.get(m.from);
      if (!l || l.offerId !== m.offer) return;
      if (l.state === "active") return this.probe(l, () => this.close(l, "their end of it ended"));
      if (m.failed === true) this.noteFailure(l);
      this.close(l, "their end of it ended");
    }
  }

  /**
   * Answers a hello with one of our own, at most once every HELLO_REPLY_MS to
   * each session. One that comes sooner is answered when that time is up, not
   * dropped: they may have ignored the last answer (as from a stranger, their
   * log not yet holding our add_member) and be asking again because they no
   * longer would.
   */
  private replyHello(to: string, room: Room) {
    const wait = (this.lastHelloReply.get(to) ?? 0) + HELLO_REPLY_MS - Date.now();
    if (wait <= 0) {
      this.lastHelloReply.set(to, Date.now());
      return this.hello(to, room);
    }
    if (this.owedHellos.has(to)) return;
    this.owedHellos.add(to);
    setTimeout(() => {
      this.owedHellos.delete(to);
      if (this.stopped || this.links.has(to) || !this.rooms.includes(room)) return;
      this.lastHelloReply.set(to, Date.now());
      this.hello(to, room);
    }, wait).unref();
  }

  private newLink(them: string, room: Room, initiator: boolean, key?: string): PeerLink | undefined {
    if (this.links.size >= MAX_LINKS) {
      this.log(`ignoring ${them}: ${MAX_LINKS} links already`);
      return undefined;
    }
    const pc = new nodeDataChannel.PeerConnection(`vine-mesh-${this.me}-${them}`, rtcConfig(this.o.ice));
    const l: PeerLink = {
      id: them,
      room,
      pc,
      them,
      key,
      state: "connecting",
      nonce: b64u(randomBytes(16)),
      lastHeard: Date.now(),
      since: new Date().toISOString(),
      initiator,
      early: [],
      kex: new Kex(),
    };
    this.links.set(them, l);
    pc.onStateChange((s) => {
      if (s === "failed" && l.state === "connecting") this.noteFailure(l);
      if (s === "failed" || s === "closed" || s === "disconnected") this.forget(l);
    });
    return l;
  }

  private async offer(them: string, key: string, room: Room) {
    // Minted TURN credentials (Cloudflare) are fetched or renewed first, if due.
    await prepareIce(this.o.ice);
    if (this.stopped || this.links.has(them) || !this.rooms.includes(room) || !this.makeWayFor(key, them)) return;
    const l = this.newLink(them, room, true, key);
    if (!l) return;
    l.offerId = b64u(randomBytes(6));
    const dc = l.pc.createDataChannel("vine-mesh");
    this.attach(l, new FramedChannel(dc));
    try {
      const offer = await gathered(l.pc, { relay: wantsRelay(this.o.ice) });
      const msg = { type: "offer", from: this.me, to: them, key: this.myKey, offer: l.offerId, sdp: offer.sdp, sdpType: offer.type };
      await room.signaller.send(msg);
      // Relays can drop messages: resend until answered.
      const retry = setInterval(() => {
        if (l.answer || this.links.get(them) !== l || this.stopped) return clearInterval(retry);
        void room.signaller.send(msg);
      }, 3000);
      retry.unref();
    } catch (e) {
      this.log(`offer to ${fingerprint(key)} failed: ${(e as Error).message}`);
      this.forget(l);
    }
  }

  private async answer(m: any, room: Room) {
    if (!this.admits(m.key) || this.isOutdated(m.key)) return;
    const offerId = typeof m.offer === "string" ? m.offer : undefined;
    const existing = this.links.get(m.from);
    if (existing && existing.offerId === offerId) {
      if (existing.answer && !existing.initiator) await existing.room.signaller.send({ type: "answer", from: this.me, to: m.from, offer: offerId, ...existing.answer });
      return;
    }
    if (existing) {
      // They gave up on the link this machine still has and are trying again: the answer to their earlier offer is no use to them.
      // A proven link is left alone (offers aren't signed). If it is dead its pings will tell, and their offer is sent again until then.
      if (existing.state === "active" || existing.initiator) return;
      this.close(existing, "they are trying again");
    }
    await prepareIce(this.o.ice);
    if (this.stopped || this.links.has(m.from) || !this.rooms.includes(room) || !this.makeWayFor(m.key, m.from)) return;
    const l = this.newLink(m.from, room, false, m.key);
    if (!l) return;
    l.offerId = offerId;
    l.pc.onDataChannel((dc) => this.attach(l, new FramedChannel(dc)));
    try {
      l.pc.setRemoteDescription(m.sdp, m.sdpType);
      const local = await gathered(l.pc, { relay: wantsRelay(this.o.ice) });
      l.answer = { sdp: local.sdp, sdpType: local.type };
      await room.signaller.send({ type: "answer", from: this.me, to: m.from, offer: offerId, ...l.answer });
    } catch (e) {
      this.log(`answer to ${m.from} failed: ${(e as Error).message}`);
      this.forget(l);
    }
  }

  private attach(l: PeerLink, ch: FramedChannel) {
    l.ch = ch;
    ch.onClose(() => this.forget(l));
    ch.onMessage((m: any) => void this.onFrame(l, m));
    const greet = () => this.send(l, { t: "hi", v: SYNC_PROTOCOL, key: this.myKey, pq: this.o.identity.pqPublicKey, nonce: l.nonce, kex: l.kex.offer });
    if (ch.dc.isOpen()) greet();
    else ch.dc.onOpen(greet);
  }

  /**
   * Every frame comes in here. Only the two handshake frames travel in the
   * clear, and only before the link has keys; everything else must be sealed
   * with them, and is opened here in the order it arrived.
   */
  private async onFrame(l: PeerLink, raw: any) {
    l.lastHeard = Date.now();
    if (raw?.t === "hi" || raw?.t === "prove") {
      if (l.sealer) return this.close(l, "handshake frame after keys");
      return this.handle(l, raw);
    }
    if (raw?.t !== "sealed") return this.close(l, "unsealed frame");
    if (!l.sealer) return this.close(l, "sealed frame before keys");
    let m: any;
    try {
      m = l.sealer.open(raw);
    } catch {
      return this.close(l, "frame did not decrypt");
    }
    if (m?.t === "hi" || m?.t === "prove" || m?.t === "sealed") return this.close(l, "bad sealed frame");
    return this.handle(l, m);
  }

  private async handle(l: PeerLink, m: any) {
    if (l.telling && m?.t !== "ping" && m?.t !== "pong") return;
    switch (m?.t) {
      case "hi": {
        if (typeof m.key !== "string" || typeof m.nonce !== "string") return this.close(l, "bad hello");
        if (l.key && l.key !== m.key) return this.close(l, "key changed");
        l.key = m.key;
        if (m.v !== SYNC_PROTOCOL) return this.otherProtocol(l, typeof m.v === "number" && m.v > SYNC_PROTOCOL);
        if (l.theirOffer) return this.close(l, "second hello");
        if (!isOffer(m.kex)) return this.close(l, "bad key exchange");
        if (!isPqKey(m.pq)) return this.close(l, "no post-quantum key");
        l.theirPq = m.pq;
        const fp = fingerprints(l.pc);
        if (!fp) return this.close(l, "no certificate fingerprints to sign");
        l.theirOffer = m.kex;
        l.mine = encapsulate(m.kex);
        // This side's fingerprint and offer, then theirs: they check it with the same, as they see them.
        const kex = bind(l.kex.offer, m.kex, l.mine.c);
        const msg = `vine-mesh-v3:${this.o.graphId}:${m.nonce}:${this.myKey}:${fp.mine}:${fp.theirs}:${kex}`;
        return this.send(l, {
          t: "prove",
          sig: this.o.identity.sign(msg),
          pqsig: this.o.identity.signPq(msg),
          proof: proof(l.room.link.secret, m.nonce, `${this.myKey}:${kex}`),
          c: l.mine.c,
          joined: this.o.myJoin() ?? null,
        });
      }
      case "prove": {
        if (!l.key || !l.theirOffer || !l.mine) return this.close(l, "prove before hello");
        if (l.state === "active" || l.sealer) return;
        const fp = fingerprints(l.pc);
        const kex = typeof m.c === "string" ? bind(l.theirOffer, l.kex.offer, m.c) : "";
        const msg = fp ? `vine-mesh-v3:${this.o.graphId}:${l.nonce}:${l.key}:${fp.theirs}:${fp.mine}:${kex}` : "";
        const ok =
          fp !== undefined &&
          kex !== "" &&
          verifySignature(l.key, msg, m.sig) &&
          verifyPqSignature(l.theirPq, msg, m.pqsig) &&
          checkProof(l.room.link.secret, l.nonce, `${l.key}:${kex}`, m.proof);
        if (!ok) return this.close(l, "proof did not verify");
        try {
          l.sealer = this.linkKeys(l, m.c);
        } catch {
          return this.close(l, "key exchange failed");
        }
        if (!this.o.isMember(l.key) && m.joined) await this.o.receive([m.joined], l.key);
        const farewell = this.o.isMember(l.key) ? undefined : this.farewellFor(l.key);
        if (!this.o.isMember(l.key) && !farewell) return this.close(l, "not a member");
        // The key they signed with must be one the graph holds for them. A member who hasn't registered one yet sends it once linked.
        const held = this.o.pqKeys(l.key);
        if (held.length && !held.includes(l.theirPq!)) return this.close(l, "not their post-quantum key");
        if (this.links.get(l.id) !== l) return;
        if (farewell) {
          l.telling = true;
          l.state = "active";
          l.early = [];
          this.toldAt.set(l.key, Date.now());
          this.log(`telling ${fingerprint(l.key)} they were removed`);
          return this.sayFarewell(l, farewell, "told they were removed");
        }
        l.state = "active";
        this.failures.delete(l.key);
        this.outdated.delete(l.key);
        // An earlier link to them (they restarted) gives way to this one, now that it is proven.
        for (const other of this.linksTo(l.key)) if (other !== l) this.close(other, "they reconnected");
        this.log(`linked with ${fingerprint(l.key)}`);
        this.o.onChange?.();
        this.o.onLinked?.(l.key, l.room === this.rooms[0]);
        this.send(l, { t: "have", have: this.o.have() });
        this.giveSecret(l);
        const told = this.o.told?.() ?? [];
        if (told.length) this.send(l, { t: "told", removals: told });
        // The other side may have checked us first and already sent its sync frames.
        for (const f of l.early.splice(0)) await this.handle(l, f);
        return;
      }
      case "have": {
        if (l.state !== "active") return void l.early.push(m);
        if (l.leaving) return;
        const missing = this.o.missing(m.have && typeof m.have === "object" ? m.have : {});
        if (missing.length) this.log(`catching ${fingerprint(l.key!)} up: ${missing.length} change(s)`);
        this.sendChanges(l, missing);
        return;
      }
      case "changes": {
        if (!Array.isArray(m.changes)) return;
        if (l.state !== "active") return void (l.early.length < 1000 && l.early.push(m));
        const fresh = await this.o.receive(m.changes, l.key!);
        this.broadcast(fresh, l.key);
        return;
      }
      case "secret": {
        if (l.state !== "active") return void (l.early.length < 1000 && l.early.push(m));
        return this.o.onSecret?.(m.secret, l.key!);
      }
      case "secret_ok": {
        if (l.state !== "active") return;
        return this.o.onSecretOk?.(m.commit, l.key!);
      }
      case "ping":
        return this.send(l, { t: "pong" });
      case "pong":
        if (l.leaving) this.o.onTold?.(l.key!);
        return;
      case "told":
        if (l.state !== "active") return void (l.early.length < 1000 && l.early.push(m));
        if (!l.leaving && Array.isArray(m.removals)) this.o.onToldBy?.(m.removals.filter((id: unknown) => typeof id === "string" && id.length <= 64).slice(0, 100));
        return;
    }
  }

  /**
   * The link's keys: X25519 between the two offers, both ML-KEM secrets (the
   * smaller key's first, as both sides see it), and the room's secret.
   */
  private linkKeys(l: PeerLink, theirC: string): Sealer {
    const key = l.key!;
    const theirs = l.kex.decapsulate(theirC);
    const low = this.myKey < key;
    const offers = low ? [l.kex.offer, l.theirOffer!] : [l.theirOffer!, l.kex.offer];
    const cts = low ? [l.mine!.c, theirC] : [theirC, l.mine!.c];
    return sessionKeys({
      secrets: [l.kex.dh(l.theirOffer!.x), ...(low ? [l.mine!.ss, theirs] : [theirs, l.mine!.ss])],
      psk: l.room.link.secret,
      transcript: bind("mesh", this.o.graphId, ...(low ? [this.myKey, key] : [key, this.myKey]), offers, cts),
      me: this.myKey,
      them: key,
    });
  }

  /** They greeted with another sync protocol than this vine's (older, or newer): no link until the older side updates. */
  private otherProtocol(l: PeerLink, newer: boolean) {
    const key = l.key!;
    const first = !this.outdated.has(key);
    this.outdated.set(key, Date.now());
    this.close(l, newer ? "they run a newer vine" : "they run an older vine");
    if (first) this.o.onOutdated?.(key, newer);
  }

  private sendChanges(l: PeerLink, changes: Change[]) {
    for (let i = 0; i < changes.length; i += BATCH) this.send(l, { t: "changes", changes: changes.slice(i, i + BATCH) });
  }

  /** Sends a frame: sealed, except the two handshake frames. Nothing else goes out before the link has keys. */
  private send(l: PeerLink, m: Record<string, unknown>) {
    const plain = m.t === "hi" || m.t === "prove";
    if (!plain && !l.sealer) return;
    try {
      l.ch?.send(plain ? m : l.sealer!.seal(m));
    } catch {
      this.forget(l);
    }
  }

  /**
   * A link that got as far as the handshake (both sides' descriptions
   * swapped through the relays) but never connected: the networks are in the
   * way, not the relays.
   */
  private noteFailure(l: PeerLink) {
    if (!l.key || !this.o.isMember(l.key) || l.state !== "connecting" || this.stopped || this.links.get(l.id) !== l) return;
    if (l.initiator && !l.answer) return; // the answer never came: a relay problem, not a network one
    const f = this.failures.get(l.key) ?? { attempts: 0, since: new Date().toISOString() };
    l.failed = true;
    f.attempts++;
    this.failures.set(l.key, f);
    this.log(`couldn't connect to ${fingerprint(l.key)} (attempt ${f.attempts}): found through the relays, but no direct or relayed route worked`);
    if (f.attempts === UNREACHABLE_AFTER) this.o.onUnreachable?.(l.key);
  }

  private close(l: PeerLink, reason: string) {
    this.log(`closing link ${l.key ? fingerprint(l.key) : l.them}: ${reason}`);
    try {
      l.pc.close();
    } catch {
      // already closed
    }
    this.forget(l);
  }

  private forget(l: PeerLink) {
    if (this.links.get(l.id) !== l) return;
    this.links.delete(l.id);
    try {
      l.pc.close();
    } catch {
      // already closed
    }
    // The other end may not notice (a connection can fail on one side only), and would keep this link and ignore hellos: tell it.
    if (!this.stopped && l.offerId) void l.room.signaller.send({ type: "gone", from: this.me, to: l.them, offer: l.offerId, ...(l.failed ? { failed: true } : {}) });
    this.o.onChange?.();
    // Look for the others again soon: this one may come straight back.
    if (!this.stopped) setTimeout(() => this.hello(), 1000).unref();
  }
}

/**
 * The group's signalling room: named from the graph id, sealed with the group
 * secret. A secret the group changed to (`changed`) has a room name of its
 * own, made from the secret itself, so someone left with an earlier secret
 * can't even tell which topic the group now uses.
 */
export function groupLink(graphId: string, secret: Buffer, changed = false): Link {
  const own = changed ? `-${b64u(createHmac("sha256", secret).update("vine-room-v1").digest()).slice(0, 22)}` : "";
  return { room: `group-${graphId}${own}`, secret };
}
