// Greeters: the few members who stay on the Nostr relays so the rest needn't
// (docs/REPLICATION.md, section 7).
//
// Every machine sends a small signed *beat* over its links, and passes on the
// beats of members its neighbours aren't linked to, so each one knows who is
// online even where it has no link to them. From those beats every machine
// works out the same ranked list, with no vote: the top two are the greeters,
// and when one goes its beats stop and the next in line moves up. Machines that
// disagree for a moment only make for an extra greeter.
//
// This file is the part with no network in it: beats, who is online, and the
// ranking. src/p2p/mesh.ts sends the beats and acts on the answers.

import { createHash } from "node:crypto";
import { verifySignature, type Identity } from "../core/identity.js";

/** How many members greet at once. */
export const GREETERS = 2;
/** A beat dated further than this from this machine's time isn't taken (machines' times are assumed right). */
const MAX_SKEW_MS = 5 * 60_000;

/** What a machine says about itself, every so often. */
export interface Beat {
  key: string;
  /** The machine's session id in the signalling rooms: what a hello or an offer is addressed to. */
  sid: string;
  /** When it was made, ms. A later one replaces an earlier one. */
  at: number;
  /** When this machine came online, ms. */
  up: number;
  /** Can it greet? Not if it couldn't reach the relays, or heard nothing through them, a short while ago. */
  can: boolean;
  /** The rooms it holds the secret of (short names), the one in use first. */
  rooms: string[];
  /** The rooms it is listening in through the relays now. */
  open: string[];
  /** The relays it uses (short hashes): the connected ones, while it listens. */
  relays: string[];
  /** How many members it is linked to. */
  links: number;
  /** It is a browser tab, which can close at any moment. */
  tab: boolean;
  /** Its owner put it forward as a greeter. */
  volunteer: boolean;
  /** It is going offline: the last beat of its session. */
  bye: boolean;
  /** Ed25519, over all of the above and the graph's id. */
  sig: string;
}

const short = (s: string) => createHash("sha256").update(s).digest("base64url").slice(0, 10);
/** A relay's name in a beat. */
export const relayId = (url: string) => short(`vine-relay:${url}`);
/** A room's name in a beat. */
export const roomId = (room: string) => short(`vine-room-id:${room}`);

const beatText = (graphId: string, b: Omit<Beat, "sig">) =>
  `vine-beat-v1:${graphId}:${JSON.stringify([b.key, b.sid, b.at, b.up, b.can, b.rooms, b.open, b.relays, b.links, b.tab, b.volunteer, b.bye])}`;

export function signBeat(identity: Identity, graphId: string, b: Omit<Beat, "key" | "sig">): Beat {
  const beat = { ...b, key: identity.publicKey };
  return { ...beat, sig: identity.sign(beatText(graphId, beat)) };
}

const names = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 32 && v.every((s) => typeof s === "string" && s.length <= 32);

/** Is this a beat, whoever sent it on, that its member really made? */
export function checkBeat(graphId: string, v: any): v is Beat {
  return (
    v !== null &&
    typeof v === "object" &&
    typeof v.key === "string" &&
    typeof v.sid === "string" &&
    v.sid.length <= 32 &&
    [v.at, v.up, v.links].every(Number.isFinite) &&
    [v.can, v.tab, v.volunteer, v.bye].every((b) => typeof b === "boolean") &&
    [v.rooms, v.open, v.relays].every(names) &&
    typeof v.sig === "string" &&
    verifySignature(v.key, beatText(graphId, v), v.sig)
  );
}

/** Who is online, from the latest beat of each member. */
export class Presence {
  private seen = new Map<string, { beat: Beat; heard: number }>();

  constructor(
    private graphId: string,
    /** How long after its last beat a member still counts as online. */
    private freshMs: number,
  ) {}

  /** Takes a beat; true if it is news (later than the one held), and so worth passing on. */
  take(v: unknown, now = Date.now()): v is Beat {
    const b = v as Beat;
    const held = this.seen.get(b?.key);
    if (held && !(b.at > held.beat.at)) return false; // most are repeats: no signature to check
    if (!(Math.abs(now - b?.at) <= MAX_SKEW_MS) || !checkBeat(this.graphId, b)) return false;
    this.seen.set(b.key, { beat: b, heard: now });
    return true;
  }

  /** A link to them closed: they count as offline until a later beat comes some other way. */
  lost(key: string): void {
    const s = this.seen.get(key);
    if (s) s.heard = -Infinity;
  }

  get(key: string, now = Date.now()): Beat | undefined {
    const s = this.seen.get(key);
    return s && !s.beat.bye && now - s.heard <= this.freshMs ? s.beat : undefined;
  }

  /** The latest beat of everyone online. */
  online(now = Date.now()): Beat[] {
    return [...this.seen.keys()].flatMap((k) => this.get(k, now) ?? []);
  }

  /** Forgets members this says are gone from the graph, and beats long out of date. */
  prune(isMember: (key: string) => boolean, now = Date.now()): void {
    for (const [k, s] of this.seen) if (!isMember(k) || now - s.beat.at > 2 * MAX_SKEW_MS) this.seen.delete(k);
  }
}

/**
 * The members who can greet in a room, best first: volunteers, then everyone
 * else, then browser tabs. Within each of those the order is a hash that
 * changes every (UTC) day, so the job moves around. A volunteer counts as one
 * only after `settleMs` online, so a machine that comes and goes doesn't keep
 * swapping the job. Members `first` picks out come before all of those.
 */
export function rank(graphId: string, room: string, beats: Beat[], settleMs: number, now = Date.now(), first?: (key: string) => boolean): Beat[] {
  const day = new Date(now).toISOString().slice(0, 10);
  const tier = (b: Beat) => (b.tab ? 2 : b.volunteer && now - b.up >= settleMs ? 0 : 1) - (first?.(b.key) ? 3 : 0);
  return beats
    .filter((b) => b.can && !b.bye && b.rooms.includes(room))
    .map((b) => ({ b, tier: tier(b), draw: createHash("sha256").update(`vine-greeter:${graphId}:${day}:${b.key}`).digest("hex") }))
    .sort((x, y) => x.tier - y.tier || (x.draw < y.draw ? -1 : 1))
    .map((r) => r.b);
}
