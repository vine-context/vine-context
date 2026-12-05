// Who is in a graph, worked out from its membership changes.
//
// Membership is changes in the same log as everything else, signed by an
// admin (or, for `rename`, by the member themselves). Every machine folds them
// in the same order (time, then author, then counter), checking each against
// the membership as it stood at that moment, so every machine agrees on who
// was a member, with which role, at any time. A data change is valid if its
// author was a member with a role that allows it at the change's time.
//
// Conflicts between admins: removal beats a later role change (a removed key
// stays out until it is added again); otherwise the later change wins. The
// graph's creator can't be removed or demoted, so a graph always has an admin.
//
// Backdating: a change's time is its author's word, so a removed or demoted
// member could sign a change dated before their removal and have it count. A
// removal (and a role change that lowers a role) therefore carries a cutoff:
// the last change of that member's, in each of their lanes, that its author
// held when signing it. A change by that member dated at or before the
// removal, numbered above the cutoff (or in a lane it doesn't name), and
// needing more than the role they were left with, is refused on every machine,
// whenever it arrives. The cost: what the member honestly wrote but had not
// yet got to that admin is refused too.
//
// That rule covers the member's writes to the graph (claims, replies, links,
// withdrawals), whichever admin removed them: those never change who is a
// member, so refusing them can't change whether the removal itself stands.
//
// A backdated membership change is different: a removed admin could "earlier"
// remove the admin who removed them, and each change would then refuse the
// other. The times are no help, since the one who lies picks theirs. So only
// the creator's removals and demotions refuse backdated membership changes.
// The creator can't be removed or demoted, so nothing they sign is ever cut,
// and their cutoffs are worked out first, from the changes alone. When
// another admin removes an admin, the removed one can still backdate a
// membership change, as before cutoffs: the creator removing or demoting them
// closes it. A removal without a cutoff (from before cutoffs, or an older
// vine) cuts nothing.
//
// Post-quantum signatures: a member's Ed25519 key is who they are, and an
// ML-DSA-87 key signs beside it (src/core/identity.ts). Which ML-DSA key is a
// member's is recorded here, in one of two ways:
//   - set with them: a graph's `create` names its creator's key, and an
//     `add_member` names the newcomer's (they proved it as they joined). A key
//     set this way is the member's only one;
//   - registered: a member from before these keys signs a `pq_key` change with
//     both keys. It carries a cutoff, the last change they had made in each of
//     their lanes.
// From then on a change of theirs counts only with that key's signature,
// unless it is at or below the cutoff. What decides is the change's number,
// not its date, so a forged change can't be dated back to before the key.
//
// A registration is trusted on the strength of Ed25519 at the time it is
// made, so it can't be told from a forged one later. So every registration
// with a valid signature of its own counts, whenever it is dated, and a change
// must satisfy all of its author's: someone who can forge a member's Ed25519
// signature can register a second key for them, which stops that member's new
// changes counting until an admin removes and adds them again, but can't sign
// as them.
//
// The context's description (what it is for, so agents can tell where a claim
// belongs) is set by an admin with `describe`; the latest one counts.

import { compareChanges, cutoffOf, MEMBER_KINDS, needs, pqSigned, RANK, ROLES, type Change, type Cutoff, type Role } from "./changes.js";
import { fingerprint, isPqKey, NAME_RE } from "./identity.js";

/** An ML-DSA-87 key of a member's, and the changes of theirs that came before it. */
export interface PqKey {
  key: string;
  /** The last change in each of the member's lanes that needn't carry this key's signature. */
  cutoff: Cutoff;
}

const NO_PQ = "it lacks its author's post-quantum signature";

export interface Member {
  key: string;
  name: string;
  role: Role;
  joined_at: string;
  added_by: string;
  invite?: { id: string; label: string | null };
  about?: Record<string, string>;
  creator: boolean;
  /** Set once removed; the member's later changes are refused. */
  removed_at?: string;
  /** When they took their current name: the earlier of two equal names keeps it. */
  named_at: string;
  /** Their ML-DSA-87 key, if it was set as they were added (or as they made the graph). */
  pq?: PqKey;
}

interface Span {
  from: number;
  role: Role | null;
}

/** One removal's or demotion's cutoff, for the member it names. */
interface Cut {
  /** The removal or demotion. */
  by: string;
  at: number;
  cutoff: Cutoff;
  /** The role the member was left with: null if removed. */
  role: Role | null;
}

/** What a cut needs to know of a change. */
type Cuttable = Pick<Change, "id" | "kind" | "author" | "at" | "seq" | "lane">;

const CUT_REASON = "it is dated before its author was removed or demoted, by an admin who had not been sent it";

function cuts(k: Cut, c: Cuttable, need: Role): boolean {
  // Only the cutoff's own entries: a lane may be called `constructor` or `toString`, which every object has.
  const lane = c.lane ?? "";
  const held = Object.hasOwn(k.cutoff, lane) ? k.cutoff[lane]! : 0;
  return c.id !== k.by && Date.parse(c.at) <= k.at && c.seq > held && RANK[need] > (k.role ? RANK[k.role] : -1);
}

export class Members {
  readonly graphId?: string;
  readonly graphName?: string;
  readonly createdAt?: string;
  /** What this context is for, as its admins described it. */
  description: string | null = null;
  descriptionSetBy: string | null = null;
  /**
   * The latest change of the group secret: a hash of the secret now in use,
   * and who was meant to get it. Unset while the graph still uses its first.
   */
  rekey?: { id: string; commit: string; author: string; at: string; members: Set<string> };
  /** The hash of every secret the group has changed to. */
  readonly commits = new Set<string>();
  private members = new Map<string, Member>();
  private spans = new Map<string, Span[]>();
  /** The cutoffs in force, by the member each names. */
  private cutsOn = new Map<string, Cut[]>();
  /** Membership changes that were refused, with why: shown in status, never applied. */
  readonly refused: { id: string; reason: string }[] = [];
  /** The ML-DSA-87 keys members registered for themselves (`pq_key`), by member. */
  private registered = new Map<string, PqKey[]>();

  constructor(changes: Iterable<Change>) {
    const list = [...changes].filter((c) => MEMBER_KINDS.has(c.kind));
    list.sort(compareChanges);
    const create = list.find((c) => c.kind === "create" && c.id === c.graph);
    if (!create) return;
    this.graphId = create.graph;
    this.graphName = String(create.body.name ?? "graph");
    this.createdAt = create.at;

    // Registered keys first, whatever their dates: they decide which other changes count.
    for (const c of list) {
      if (c.kind !== "pq_key") continue;
      const cutoff = cutoffOf(c.body);
      if (!cutoff || !isPqKey(c.body.pq) || !pqSigned(c, c.body.pq)) continue;
      const keys = this.registered.get(c.author) ?? [];
      if (!keys.some((k) => k.key === c.body.pq)) keys.push({ key: c.body.pq, cutoff });
      this.registered.set(c.author, keys);
    }

    // The membership changes the creator's cutoffs refuse: see "Backdating" at the top of this file.
    const cut = new Set<string>();
    for (const r of list) {
      if (r.author !== create.author || (r.kind !== "remove_member" && r.kind !== "set_role")) continue;
      const cutoff = cutoffOf(r.body);
      const key = r.body.key;
      if (!cutoff || typeof key !== "string" || key === create.author) continue;
      if (r.kind === "set_role" && !ROLES.includes(r.body.role)) continue;
      const k: Cut = { by: r.id, at: Date.parse(r.at), cutoff, role: r.kind === "remove_member" ? null : r.body.role };
      for (const c of list) if (c.author === key && cuts(k, c, needs(c.kind))) cut.add(c.id);
    }
    this.run(list, create, cut);
  }

  /** Folds the membership changes in order, leaving out the cut ones. */
  private run(list: Change[], create: Change, cut: Set<string>) {
    this.description = null;
    this.descriptionSetBy = null;
    this.rekey = undefined;
    this.commits.clear();
    this.members.clear();
    this.spans.clear();
    this.cutsOn.clear();
    this.refused.length = 0;
    for (const c of list) {
      const why = cut.has(c.id) ? CUT_REASON : this.fold(c, create);
      if (why) this.refused.push({ id: c.id, reason: why });
    }
  }

  /** Notes an admin's cutoff for a member. It counts even if the member was already removed: two admins may remove at once. */
  private noteCut(c: Change, key: string, role: Role | null) {
    const cutoff = cutoffOf(c.body);
    if (!cutoff) return;
    const ks = this.cutsOn.get(key) ?? [];
    ks.push({ by: c.id, at: Date.parse(c.at), cutoff, role });
    this.cutsOn.set(key, ks);
  }

  /** Does any removal or demotion here carry a cutoff? Then a membership change can refuse data already applied. */
  get hasCuts(): boolean {
    return this.cutsOn.size > 0;
  }

  /**
   * Is this write to the graph cut off by its author's removal or demotion?
   * `need` is the role it needs (by default its kind's; admin for withdrawing
   * another's item). Membership changes are cut when the log is folded.
   */
  cutOff(c: Cuttable, need: Role = needs(c.kind)): boolean {
    return (this.cutsOn.get(c.author) ?? []).some((k) => cuts(k, c, need));
  }

  /** The ML-DSA-87 keys a change by this member must be signed with: the one set with them, else those they registered. */
  pqKeys(key: string): PqKey[] {
    const set = this.members.get(key)?.pq;
    return set ? [set] : (this.registered.get(key) ?? []);
  }

  /** Does the change carry every post-quantum signature its author's keys ask of it? True for an author with no such key. */
  pqOk(c: Change): boolean {
    const lane = c.lane ?? "";
    return this.pqKeys(c.author).every((k) => c.seq <= (Object.hasOwn(k.cutoff, lane) ? k.cutoff[lane]! : 0) || pqSigned(c, k.key));
  }

  private fold(c: Change, create: Change): string | undefined {
    const t = Date.parse(c.at);
    const by = this.members.get(c.author);
    const isAdmin = by && !by.removed_at && by.role === "admin";
    const b = c.body;
    // A registration is checked on its own (above); everything else needs its author's post-quantum signature.
    if (c.kind !== "pq_key" && c !== create && !this.pqOk(c)) return NO_PQ;
    switch (c.kind) {
      case "create": {
        if (c !== create) return "a graph is created once";
        const name = cleanName(b.creator_name) ?? "creator";
        // A creator's key counts only if the create change itself is signed with it.
        const pq = isPqKey(b.pq) && pqSigned(c, b.pq) ? { key: b.pq, cutoff: {} } : undefined;
        this.put({ key: c.author, name, role: "admin", joined_at: c.at, added_by: c.author, creator: true, named_at: c.at, ...(pq ? { pq } : {}) });
        this.span(c.author, t, "admin");
        const d = cleanDescription(b.description);
        if (d) {
          this.description = d;
          this.descriptionSetBy = c.author;
        }
        return;
      }
      case "add_member": {
        if (!isAdmin) return "only an admin can add someone";
        const key = typeof b.key === "string" && b.key.length === 43 ? b.key : undefined;
        const name = cleanName(b.name);
        const role = ROLES.includes(b.role) ? (b.role as Role) : undefined;
        if (!key || !name || !role) return "bad add_member";
        const existing = this.members.get(key);
        if (existing && !existing.removed_at) return "already a member";
        // The newcomer's key, and (for someone added again) the changes of theirs from before it.
        const pqCutoff = b.pq === undefined ? undefined : cutoffOf({ cutoff: b.pq_cutoff ?? {} });
        if (b.pq !== undefined && (!isPqKey(b.pq) || !pqCutoff)) return "bad add_member";
        this.put({
          key,
          name,
          role,
          joined_at: c.at,
          added_by: c.author,
          invite: b.invite && typeof b.invite.id === "string" ? { id: b.invite.id, label: typeof b.invite.label === "string" ? b.invite.label : null } : undefined,
          about: cleanAbout(b.about),
          creator: false,
          named_at: c.at,
          ...(pqCutoff ? { pq: { key: b.pq, cutoff: pqCutoff } } : {}),
        });
        this.span(key, t, role);
        return;
      }
      case "set_role": {
        if (!isAdmin) return "only an admin can change roles";
        if (cutoffOf(b) === null) return "bad set_role";
        const m = typeof b.key === "string" ? this.members.get(b.key) : undefined;
        if (!m) return "not a member";
        if (!ROLES.includes(b.role)) return "bad role";
        if (m.creator && b.role !== "admin") return "the graph's creator stays an admin";
        this.noteCut(c, m.key, b.role);
        if (m.removed_at) return "not a member";
        m.role = b.role;
        this.span(m.key, t, b.role);
        return;
      }
      case "remove_member": {
        if (!isAdmin) return "only an admin can remove someone";
        if (cutoffOf(b) === null) return "bad remove_member";
        const m = typeof b.key === "string" ? this.members.get(b.key) : undefined;
        if (!m) return "not a member";
        if (m.creator) return "the graph's creator can't be removed";
        this.noteCut(c, m.key, null);
        if (m.removed_at) return "not a member";
        m.removed_at = c.at;
        this.span(m.key, t, null);
        return;
      }
      case "describe": {
        if (!isAdmin) return "only an admin can describe the context";
        this.description = cleanDescription(b.description);
        this.descriptionSetBy = c.author;
        return;
      }
      case "rekey": {
        if (!isAdmin) return "only an admin can change the group secret";
        const keys = Array.isArray(b.members) ? b.members : undefined;
        if (typeof b.commit !== "string" || b.commit.length !== 43 || !keys || !keys.every((k: unknown) => typeof k === "string")) return "bad rekey";
        this.rekey = { id: c.id, commit: b.commit, author: c.author, at: c.at, members: new Set(keys as string[]) };
        this.commits.add(b.commit);
        return;
      }
      case "pq_key": {
        if (!by) return "not a member";
        if (by.pq) return "this member's post-quantum key was set when they were added";
        if (!this.registered.get(c.author)?.some((k) => k.key === b.pq)) return "bad pq_key";
        return;
      }
      case "rename": {
        if (!by || by.removed_at) return "not a member";
        const name = cleanName(b.name);
        if (!name) return "bad name";
        by.name = name;
        by.named_at = c.at;
        return;
      }
    }
    return "not a membership change";
  }

  private put(m: Member) {
    this.members.set(m.key, m);
  }

  private span(key: string, from: number, role: Role | null) {
    const s = this.spans.get(key) ?? [];
    s.push({ from, role });
    this.spans.set(key, s);
  }

  /** The key's role at a moment, or null if it wasn't a member then. */
  roleAt(key: string, at: string): Role | null {
    const t = Date.parse(at);
    let role: Role | null = null;
    for (const s of this.spans.get(key) ?? []) if (s.from <= t) role = s.role;
    return role;
  }

  /** May this key make a change needing `needs` at that moment? */
  allows(key: string, at: string, needs: Role): boolean {
    const r = this.roleAt(key, at);
    return r !== null && RANK[r] >= RANK[needs];
  }

  get(key: string): Member | undefined {
    return this.members.get(key);
  }

  /** Has this member a post-quantum signature key, so that nobody can sign as them with a forged Ed25519 signature? */
  hasPq(key: string): boolean {
    return this.pqKeys(key).length > 0;
  }

  /** Current members (not removed). */
  current(): Member[] {
    return [...this.members.values()].filter((m) => !m.removed_at);
  }

  all(): Member[] {
    return [...this.members.values()];
  }

  isMember(key: string): boolean {
    const m = this.members.get(key);
    return Boolean(m && !m.removed_at);
  }

  byName(name: string): Member | undefined {
    return this.current().find((m) => m.name === name || this.displayName(m.key) === name);
  }

  /**
   * The name to show for a key. If two current members have the same name,
   * the one who took it first keeps it; the other is shown with their key
   * fingerprint after it until they rename.
   */
  displayName(key: string): string {
    const m = this.members.get(key);
    if (!m) return fingerprint(key);
    const clash = this.current().some((o) => o.key !== key && o.name === m.name && (o.named_at < m.named_at || (o.named_at === m.named_at && o.key < key)));
    return clash ? `${m.name} (${fingerprint(key)})` : m.name;
  }

  creator(): Member | undefined {
    return this.all().find((m) => m.creator);
  }

  /**
   * May this key be given the group secret now in use? Only a current member
   * the secret was made for, or one who joined after it was made: a machine
   * that hasn't heard of a removal yet must not pass the secret to the
   * removed member.
   */
  mayHoldSecret(key: string): boolean {
    const m = this.members.get(key);
    if (!m || m.removed_at) return false;
    if (!this.rekey) return true;
    return this.rekey.members.has(key) || Date.parse(m.joined_at) >= Date.parse(this.rekey.at);
  }

  /**
   * Has someone who isn't a member now been given the secret in use? Then it
   * must change. (A removal's own admin changes it in the same breath; this
   * also catches two admins acting apart, and graphs from before secrets changed.)
   */
  secretExposed(): boolean {
    if (!this.rekey) return this.all().some((m) => m.removed_at);
    return [...this.rekey.members].some((k) => !this.isMember(k));
  }

  /** Whose machine changes the secret when it is found exposed: the admin who last changed it, else the creator. */
  secretKeeper(): string | undefined {
    const last = this.rekey?.author;
    if (last && this.roleAt(last, new Date().toISOString()) === "admin") return last;
    return this.creator()?.key;
  }
}

/** A context's description: one line or a short paragraph, up to 500 characters. */
export function cleanDescription(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const d = v.replace(/\s+/g, " ").trim().slice(0, 500);
  return d || null;
}

function cleanName(v: unknown): string | undefined {
  return typeof v === "string" && NAME_RE.test(v.trim()) ? v.trim() : undefined;
}

/** Keeps only short, printable strings from what a member said about their install. */
export function cleanAbout(a: unknown): Record<string, string> | undefined {
  if (!a || typeof a !== "object") return undefined;
  const out: Record<string, string> = {};
  for (const k of ["agent", "agent_version", "vine", "platform"]) {
    const v = (a as Record<string, unknown>)[k];
    if (typeof v === "string" && v.trim()) out[k] = v.replace(/[^\x20-\x7e]/g, "").trim().slice(0, 60);
  }
  return Object.keys(out).length ? out : undefined;
}
