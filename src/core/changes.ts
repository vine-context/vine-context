// Changes: the unit of replication. Every write to a graph, and every change
// to who is in it, is one change, signed by its author's keys (Ed25519, and
// ML-DSA-87 beside it: see `pqsig`). Each machine
// keeps every change it has seen (the log) and builds its Relate store from
// them; two machines with the same changes end up with the same graph.
//
// A change is made, applied locally at once, and (for writes) held on its
// author's machine for a few seconds so it can be taken back; only then is it
// numbered (`seq`), signed and sent. Each author numbers their own changes 1,
// 2, 3 … with no gaps, so "what I have" is one number per author.

import { randomBytes } from "node:crypto";
import type { Identity } from "./identity.js";
import { PQ_SIG_LEN, verifyPqSignature, verifySignature } from "./identity.js";

export type Role = "reader" | "contributor" | "admin";
export const RANK: Record<Role, number> = { reader: 0, contributor: 1, admin: 2 };
export const ROLES: Role[] = ["reader", "contributor", "admin"];

/** Writes to the graph's content. */
type DataKind = "claim" | "question" | "reply" | "link" | "withdraw";
/** Changes to who is in the graph. */
type MemberKind = "create" | "add_member" | "set_role" | "remove_member" | "rename" | "describe" | "rekey" | "pq_key";
export type Kind = DataKind | MemberKind;
export const DATA_KINDS = new Set<Kind>(["claim", "question", "reply", "link", "withdraw"]);
export const MEMBER_KINDS = new Set<Kind>(["create", "add_member", "set_role", "remove_member", "rename", "describe", "rekey", "pq_key"]);

export interface Change {
  /** UUIDv7: unique, and roughly time-ordered. */
  id: string;
  /** The graph's id: the id of its `create` change. Equal to `id` for the create change itself. */
  graph: string;
  kind: Kind;
  /** The author's Ed25519 public key (base64url). */
  author: string;
  /** The author's own counter, 1, 2, 3 … with no gaps (within `lane`, if there is one). */
  seq: number;
  /**
   * Set by a machine that fetched the graph again when it already held changes
   * of its own (it lost its copy): a random label for its new run of numbers,
   * which start at 1 again. Without it the machine could reuse a number that
   * another member already holds a different change for.
   */
  lane?: string;
  /** When it was made, ISO 8601. Machine clocks are assumed to be in sync. */
  at: string;
  body: Record<string, any>;
  /** Ed25519 signature over everything above (canonical JSON). */
  sig: string;
  /**
   * The author's ML-DSA-87 signature over the same. Every change made by a
   * vine with post-quantum keys carries one; whether a change must is decided
   * by its author's registered key (src/core/members.ts).
   */
  pqsig?: string;
}

export type Unsigned = Omit<Change, "seq" | "sig" | "pqsig" | "lane">;

/** What a change's `seq` counts within: its author, or its author's lane. */
export const laneOf = (c: Pick<Change, "author" | "lane">): string => (c.lane ? `${c.author}:${c.lane}` : c.author);
const LANE = /^[A-Za-z0-9_-]{8,16}$/;

/** A time-ordered UUID (version 7). */
export function uuidv7(now = Date.now()): string {
  const b = randomBytes(16);
  b.writeUIntBE(now, 0, 6);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** JSON with object keys sorted at every level, so the same change always signs the same way. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
    .join(",")}}`;
}

type Bare = Omit<Change, "sig" | "pqsig">;
const signedText = (c: Bare) => `vine-change-v1:${canonical({ ...c })}`;
const pqSignedText = (c: Bare) => `vine-change-pq-v1:${canonical({ ...c })}`;

export function signChange(c: Bare, identity: Identity): Change {
  if (c.author !== identity.publicKey) throw new Error("A change can only be signed by its author.");
  return { ...c, sig: identity.sign(signedText(c)), pqsig: identity.signPq(pqSignedText(c)) };
}

/** Does the change carry an ML-DSA-87 signature that verifies with this key? */
export function pqSigned(c: Change, pqPublicKey: string): boolean {
  const { sig: _sig, pqsig, ...rest } = c;
  return verifyPqSignature(pqPublicKey, pqSignedText(rest), pqsig);
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KINDS = new Set<Kind>([...DATA_KINDS, ...MEMBER_KINDS]);

/**
 * The shape and Ed25519 signature of a change, before anything about the graph
 * is checked. Its ML-DSA signature is checked against its author's registered
 * key, which only the graph's membership knows.
 */
export function wellFormed(c: unknown): c is Change {
  if (!c || typeof c !== "object") return false;
  const x = c as Change;
  if (typeof x.id !== "string" || !UUID.test(x.id)) return false;
  if (typeof x.graph !== "string" || !UUID.test(x.graph)) return false;
  if (!KINDS.has(x.kind)) return false;
  if (typeof x.author !== "string" || x.author.length !== 43) return false;
  if (!Number.isInteger(x.seq) || x.seq < 1) return false;
  if (x.lane !== undefined && (typeof x.lane !== "string" || !LANE.test(x.lane))) return false;
  if (typeof x.at !== "string" || !ISO.test(x.at) || Number.isNaN(Date.parse(x.at))) return false;
  if (!x.body || typeof x.body !== "object" || Array.isArray(x.body)) return false;
  if (x.pqsig !== undefined && (typeof x.pqsig !== "string" || x.pqsig.length !== PQ_SIG_LEN)) return false;
  const { sig, pqsig: _pqsig, ...rest } = x;
  return verifySignature(x.author, signedText(rest), sig);
}

/** The order every machine applies changes in: time, then author, then the author's lane and counter. */
export function compareChanges(a: Pick<Change, "at" | "author" | "seq" | "lane">, b: Pick<Change, "at" | "author" | "seq" | "lane">): number {
  const t = Date.parse(a.at) - Date.parse(b.at);
  if (t) return t;
  if (a.author !== b.author) return a.author < b.author ? -1 : 1;
  const [la, lb] = [a.lane ?? "", b.lane ?? ""];
  if (la !== lb) return la < lb ? -1 : 1;
  return a.seq - b.seq;
}

/**
 * The least role a change's author needs for it to count. A `withdraw` of
 * someone else's item needs admin too: that is checked where it is applied.
 */
export function needs(kind: Kind): Role {
  if (DATA_KINDS.has(kind)) return "contributor";
  return kind === "rename" || kind === "create" || kind === "pq_key" ? "reader" : "admin";
}

/**
 * What a removal or demotion says its author held of the member's changes when
 * it was signed: the last `seq` in each of the member's lanes ("" is the lane
 * with no name). Signed with the change, so every machine reads the same one.
 */
export type Cutoff = Record<string, number>;

/** The cutoff in a change's body: undefined if it has none, null if it is malformed. */
export function cutoffOf(body: Record<string, any>): Cutoff | undefined | null {
  const c = body.cutoff;
  if (c === undefined) return undefined;
  if (!c || typeof c !== "object" || Array.isArray(c)) return null;
  const entries = Object.entries(c);
  if (entries.length > 256) return null;
  for (const [lane, seq] of entries) if ((lane !== "" && !LANE.test(lane)) || !Number.isInteger(seq) || (seq as number) < 0) return null;
  return c as Cutoff;
}

/** How many changes a machine has from each author (or author's lane): what it tells the other side when they sync. */
export type Have = Record<string, number>;
