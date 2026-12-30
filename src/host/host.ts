// The host: one long-running process per graph on each member's machine. It
// owns this machine's copy of the graph: the change log, the Relate store
// built from it, and the group secret.
//
// - Agent sessions on this machine reach it through a local socket, with this
//   machine's role in the graph.
// - A write is checked, made into a change, applied here at once, and held
//   for HOLD_MS so it can be taken back; then it is numbered, signed and sent.
// - While sharing (the default), it is in the mesh: linked to every other
//   online member, swapping the changes each side lacks. If this machine is
//   an admin it also answers the join codes it made.
// - Removing someone changes the group secret: the admin's machine logs a
//   `rekey` change holding the new secret's hash, and the secret itself is
//   passed over proven links. A machine takes a secret only if it matches the
//   log's latest hash, and stays in the earlier secret's room for a while so
//   members who were away can still be found and given the new one.
// - Changes from others are checked (signature, graph, the author's role at
//   the change's time) and applied. A membership change that arrives "in the
//   past" rebuilds the store from the log, so every machine ends up the same.

import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { dirname, join } from "node:path";
import { updateCommand } from "../core/install-kind.js";
import { compareChanges, DATA_KINDS, MEMBER_KINDS, RANK, ROLES, signChange, uuidv7, wellFormed, type Change, type Cutoff, type Role, type Unsigned } from "../core/changes.js";
import { Graph, ToolError, type ApplyContext, type Caller } from "../core/graph.js";
import { PQ_SIGNATURE, defaultName, fingerprint, loadIdentity, NAME_RE, type Identity } from "../core/identity.js";
import { ChangeLog } from "../core/log.js";
import { cleanDescription, Members, type Member } from "../core/members.js";
import { repeatNote, type Repeat } from "../core/repeats.js";
import { autoShare } from "../core/paths.js";
import { InviteDesk, type Admission, type Newcomer } from "../p2p/invites.js";
import { b64u, formatCode, unb64u, type Link } from "../p2p/link.js";
import { groupLink, Mesh, type EarlierRoom, type MeshOptions } from "../p2p/mesh.js";
import { lineReader, type Event, type Message, type Request } from "../p2p/protocol.js";
import { prepareIce, resolveIce, storedIce, type IceSource } from "../p2p/ice.js";
import { joinBlockedAdvice, unreachableAdvice } from "../p2p/advice.js";
import { nostrSignaller, type SignalFactory } from "../p2p/signal.js";
import { briefing, digest } from "./digest.js";
import { appendNews } from "./news.js";
import { InviteStore, hostDir, inviteLink, isLive, socketPath } from "./state.js";

/** How long a write stays on this machine, where Undo removes it without trace, before it is sent. */
const HOLD_MS = Number(process.env.VINE_HOLD_MS ?? 10_000);

export interface HostOptions {
  dataDir: string;
  graph: string;
  /** This machine's name in its graphs (default: the identity's). */
  user?: string;
  identity?: Identity;
  /** Exit after this many seconds with no local clients and no sharing. 0 never exits. */
  idleSeconds?: number;
  signal?: SignalFactory;
  /** STUN/TURN servers. Left out, each new link reads this machine's setting (`vine turn set`, or VINE_ICE). */
  ice?: IceSource;
  /** Tests: "relay" allows only links through the TURN server. */
  icePolicy?: "all" | "relay";
  /** Overrides HOLD_MS (tests). */
  holdMs?: number;
  /** How long the machine that must change an exposed group secret waits first, in case the change is already on its way (default 3 s). */
  rekeyWaitMs?: number;
  /** This host runs in a browser tab: the last to be picked as a greeter. */
  tab?: boolean;
  /** Overrides the mesh's ping, hello and connect times (tests). */
  meshTiming?: Pick<MeshOptions, "pingMs" | "helloMs" | "connectMs" | "beatMs" | "helpMs" | "calmMs" | "settleMs">;
  /**
   * The time, in ms, that this host's own changes are dated and their ids made from (default: the machine's clock).
   * Only `vine demo` passes one, to date its story when it happened. It can only be given in code: no command,
   * tool argument, socket request or environment variable sets it. Timers, links and invites keep the real time.
   */
  clock?(): number;
  log?(msg: string): void;
  onStop?(): void;
}

/** `quiet`: every member has moved on, and only someone removed may still turn up in its room. */
interface Earlier {
  secret: string;
  until: number;
  quiet?: boolean;
}

interface Untold {
  key: string;
  /** The id of the change that removed them. */
  removal: string;
  until: number;
}

interface GroupInfo {
  id: string;
  name: string;
  /** The group secret in use on this machine, base64url. */
  secret: string;
  /** Earlier secrets whose rooms this machine still listens in, newest first, each until its time is up. */
  previous?: Earlier[];
  /** Members removed who may not know it yet, on an admin's machine: it tells them if they turn up, until their time is up. */
  untold?: Untold[];
  /** Removals (by change id) known to have been heard by the one removed, passed on to members who link later. */
  told?: { removal: string; until: number }[];
  /** This machine's lane for numbering its changes, if it fetched the graph again (see Change.lane). */
  lane?: string;
}

/** How long a machine stays in an earlier secret's room for members who haven't got the new one, or someone who hasn't heard they were removed. */
const KEEP_EARLIER_MS = 30 * 24 * 3600_000;
/** The most removals remembered as heard. */
const MAX_TOLD = 100;

/** The hash of a group secret, as a `rekey` change records it. */
const commitOf = (secret: string): string => b64u(createHash("sha256").update(unb64u(secret)).digest());

export class HostRunningError extends Error {}

/**
 * Hosts in this process that stopped with work still under way, by socket.
 * The next host for the same graph uses the same store, so it waits for that
 * work to end before opening it.
 */
const windingDown = new Map<string, Promise<void>>();

/** True if a host answers on the socket. */
export function hostAlive(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createConnection(path);
    const done = (v: boolean) => {
      s.destroy();
      resolve(v);
    };
    s.once("connect", () => done(true));
    s.once("error", () => done(false));
    setTimeout(() => done(false), 1000).unref();
  });
}

const groupFile = (dataDir: string, graph: string) => join(hostDir(dataDir, graph), "group.json");

export function readGroup(dataDir: string, graph: string): GroupInfo | undefined {
  try {
    const g = JSON.parse(readFileSync(groupFile(dataDir, graph), "utf8"));
    return typeof g.id === "string" && typeof g.secret === "string" ? g : undefined;
  } catch {
    return undefined;
  }
}

function writeGroup(dataDir: string, graph: string, g: GroupInfo) {
  const file = groupFile(dataDir, graph);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(g, null, 1) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

/**
 * renameSync, tried again for a few seconds while Windows says the folder is busy: a host that
 * was just stopped can hold its files open until its process has fully exited.
 */
function renameRetrying(from: string, to: string): void {
  for (let i = 0; ; i++) {
    try {
      return renameSync(from, to);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= 30 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

/**
 * Moves a stopped context to a new local name: its store, its host folder
 * (group, change log, invites, peers) and the name in its group file. The name
 * is this machine's label: the id, which the other members know it by, stays.
 */
export function moveContext(dataDir: string, from: string, to: string): void {
  const graphs = join(dataDir, "graphs");
  const hosts = join(dataDir, "hosts");
  if (existsSync(join(graphs, to)) || existsSync(join(hosts, to))) throw new Error(`There's already a context '${to}' on this machine.`);
  renameSync(join(graphs, from), join(graphs, to));
  try {
    if (existsSync(join(hosts, from))) renameRetrying(join(hosts, from), join(hosts, to));
  } catch (e) {
    renameSync(join(graphs, to), join(graphs, from)); // don't leave the context half renamed
    throw e;
  }
  const g = readGroup(dataDir, to);
  if (g) writeGroup(dataDir, to, { ...g, name: to });
}

/**
 * Puts a graph someone shared with us on this machine, before its host starts:
 * the group details and the change log from the welcome. Returns false if this
 * machine already has a different graph under that name.
 */
export function placeReplica(dataDir: string, graph: string, group: GroupInfo, changes: Change[], me?: string): boolean {
  const have = readGroup(dataDir, graph);
  if (have && have.id !== group.id) return false;
  // The log already holds changes this machine made: it lost its copy and is fetching it again.
  // Other members may hold later changes of its that this log lacks, so it numbers from 1 in a new lane.
  const again = Boolean(me) && changes.some((c) => c && c.author === me);
  if (!have) writeGroup(dataDir, graph, { id: group.id, name: group.name, secret: group.secret, ...(again ? { lane: b64u(randomBytes(9)) } : {}) });
  const log = new ChangeLog(hostDir(dataDir, graph));
  for (const c of changes) if (wellFormed(c) && c.graph === group.id) log.add(c);
  return true;
}

/** Order-independent digest of the changes a store holds: tells whether the store matches the log. */
class Digest {
  private x = Buffer.alloc(32);
  private n = 0;
  add(id: string) {
    const h = createHash("sha256").update(id).digest();
    for (let i = 0; i < 32; i++) this.x[i]! ^= h[i]!;
    this.n++;
  }
  toString() {
    return `${this.n}:${this.x.toString("hex")}`;
  }
}

export class Host {
  readonly socket: string;
  readonly identity: Identity;
  private server!: Server;
  private clients = new Set<Socket>();
  private log: ChangeLog;
  members: Members;
  private group!: GroupInfo;
  private invites: InviteStore;
  private mesh?: Mesh;
  private desk?: InviteDesk;
  private idleTimer?: NodeJS.Timeout;
  private releaseTimer?: NodeJS.Timeout;
  private stopped = false;
  private digest = new Digest();
  /** Data changes not applied because their author couldn't make them (re-checked on rebuild). */
  private refused = new Map<string, string>();
  private maxDataAt = 0;
  private busy: Promise<unknown> = Promise.resolve();
  /** Work that follows a sync outside `busy` (the digest): reads of the store that may outlast a stop. */
  private after: Promise<unknown> = Promise.resolve();
  /** Admissions wait their turn, so two machines can't both take one code. (Not `busy`: admitting makes a membership change, which queues there.) */
  private admitting: Promise<unknown> = Promise.resolve();
  /** Members known to hold the secret in use: once that is everyone, the earlier rooms are left. */
  private moved = new Set<string>();
  /** Secrets members sent before the `rekey` they belong to arrived. */
  private candidates: { secret: string; from: string }[] = [];
  /** A secret this machine just made, taken into use once its `rekey` is logged. */
  private madeSecret?: string;
  private rekeyTimer?: NodeJS.Timeout;
  /** This machine's greeter setting, once read. */
  private volunteer?: boolean;
  /** The latest sync digests (what others' changes meant for this machine's person), newest last. */
  private digests: { at: string; lines: string[] }[] = [];

  private constructor(
    readonly graph: Graph,
    private o: HostOptions,
  ) {
    this.socket = socketPath(o.dataDir, o.graph);
    this.identity = o.identity ?? loadIdentity(o.dataDir, o.user ?? defaultName(o.dataDir));
    this.log = new ChangeLog(hostDir(o.dataDir, o.graph));
    this.members = new Members(this.log.all());
    this.invites = new InviteStore(hostDir(o.dataDir, o.graph));
  }

  static async start(o: HostOptions): Promise<Host> {
    const path = socketPath(o.dataDir, o.graph);
    if (await hostAlive(path)) throw new HostRunningError(`A host for graph '${o.graph}' is already running.`);
    await windingDown.get(path);
    const graph = await Graph.open({ dataDir: o.dataDir, name: o.graph, log: o.log });
    const host = new Host(graph, o);
    await host.init();
    await host.listen();
    if (host.sharingWanted()) host.startSharing();
    host.armIdle();
    return host;
  }

  private get holdMs() {
    return this.o.holdMs ?? HOLD_MS;
  }

  private say(m: string) {
    this.o.log?.(m);
  }

  get me(): string {
    return this.identity.publicKey;
  }

  /** Runs state changes one at a time. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.busy.then(fn, fn);
    this.busy = run.catch(() => undefined);
    return run;
  }

  // ---- Start-up ---------------------------------------------------------

  private async init() {
    const group = readGroup(this.o.dataDir, this.o.graph);
    if (group) this.group = group;
    else if (!this.log.size) await this.createGraph();
    else throw new Error(`Graph '${this.o.graph}' has a change log but no group details (${groupFile(this.o.dataDir, this.o.graph)}).`);
    this.members = new Members(this.log.all());
    if (this.members.graphId !== this.group.id) throw new Error(`Graph '${this.o.graph}': its change log has no create change for ${this.group.id}.`);

    // The store must hold exactly what the log (and the held changes) say.
    const expected = new Digest();
    for (const c of this.log.all()) expected.add(c.id);
    for (const h of this.log.heldChanges()) expected.add(h.change.id);
    if ((await this.graph.getApplied()) !== expected.toString()) await this.rebuild();
    else {
      this.digest = expected;
      for (const c of this.log.all()) if (DATA_KINDS.has(c.kind)) this.maxDataAt = Math.max(this.maxDataAt, Date.parse(c.at));
    }
    await this.syncMyName();
    await this.registerPq();
    this.scheduleRelease();
    this.checkSecret();
  }

  /** A new graph: this machine is its creator. */
  private async createGraph() {
    const { id, at: now } = this.stamp();
    this.group = { id, name: this.o.graph, secret: b64u(randomBytes(32)) };
    this.log.add(signChange({ id, graph: id, kind: "create", author: this.me, seq: 1, at: now, body: { name: this.o.graph, creator_name: this.identity.name, pq: this.identity.pqPublicKey } }, this.identity));
    writeGroup(this.o.dataDir, this.o.graph, this.group);
    await this.graph.reset();
  }

  /** The id and time of a change made here, now: both from the one reading of the clock. */
  private stamp(): { id: string; at: string } {
    const ms = this.o.clock?.() ?? Date.now();
    return { id: uuidv7(ms), at: new Date(ms).toISOString() };
  }

  /** Makes, signs and logs a change at once (membership changes are never held). */
  private signNow(kind: Change["kind"], body: Record<string, unknown>): Change {
    const c = signChange({ ...this.stamp(), graph: this.group.id, kind, author: this.me, ...this.numbered(), body }, this.identity);
    this.log.add(c);
    return c;
  }

  /** The next number for a change of this machine's, in its lane if it has one. */
  private numbered(): { seq: number; lane?: string } {
    const lane = this.group.lane;
    return { seq: this.log.nextSeq(this.me, lane), ...(lane ? { lane } : {}) };
  }

  /**
   * A member from before post-quantum keys registers this machine's: from then
   * on only changes signed with it count as theirs, apart from those already made.
   */
  private async registerPq() {
    const m = this.members.get(this.me);
    if (!m || m.removed_at) return;
    const mine = this.identity.pqPublicKey;
    if (this.members.pqKeys(this.me).some((k) => k.key === mine)) return;
    if (m.pq) return this.say("this machine's post-quantum key is not the one this graph holds for it, so its changes will be refused: ask an admin to remove you and send a new join code");
    // Every change this machine has made, in each of its lanes: those came before the key.
    const made = new Map<string, number>([["", 0]]);
    for (const c of this.log.all()) if (c.author === this.me) made.set(c.lane ?? "", Math.max(made.get(c.lane ?? "") ?? 0, c.seq));
    await this.member("pq_key", { pq: mine, cutoff: Object.fromEntries(made) });
    this.say("registered this machine's post-quantum signature key");
  }

  /** If this machine's name changed, tell the graph. */
  private async syncMyName() {
    const m = this.members.get(this.me);
    if (m && !m.removed_at && m.name !== this.identity.name && NAME_RE.test(this.identity.name)) await this.renameTo(this.identity.name);
  }

  // ---- Applying ---------------------------------------------------------

  private ctx(): ApplyContext {
    return {
      name: (key) => this.members.displayName(key),
      isAdmin: (key, at, change) => {
        if (this.members.roleAt(key, at) !== "admin") return false;
        // A demoted admin's change dated before the demotion, which the demoting admin had not been sent, has no admin power.
        const c = change ? this.log.get(change) : undefined;
        return !(c && this.members.cutOff(c, "admin"));
      },
    };
  }

  /** Applies a data change if its author could make it then. */
  private async applyData(c: Pick<Change, "id" | "kind" | "author" | "at" | "body"> & Partial<Pick<Change, "seq" | "lane" | "sig">>, own = false) {
    const needs: Role = "contributor";
    const allowed = own || this.members.allows(c.author, c.at, needs);
    if (!allowed) {
      this.refused.set(c.id, "its author couldn't make this change at that time");
      return { status: "refused" as const, reason: "not allowed" };
    }
    // Dated when its author could write, but the admin who removed or demoted them had not been sent it (see members.ts).
    if (!own && c.seq !== undefined && this.members.cutOff({ ...c, seq: c.seq })) {
      this.refused.set(c.id, "it is dated before its author was removed or demoted, by an admin who had not been sent it");
      return { status: "refused" as const, reason: "not allowed" };
    }
    // Its author has a post-quantum key, and this isn't signed with it: an Ed25519 signature alone no longer speaks for them.
    if (!own && c.seq !== undefined && c.sig !== undefined && !this.members.pqOk(c as Change)) {
      this.refused.set(c.id, "it lacks its author's post-quantum signature");
      return { status: "refused" as const, reason: "not allowed" };
    }
    this.refused.delete(c.id);
    const r = await this.graph.apply(c, this.ctx());
    if (r.status === "refused") this.refused.set(c.id, r.reason);
    this.maxDataAt = Math.max(this.maxDataAt, Date.parse(c.at));
    return r;
  }

  /**
   * Does a newly registered post-quantum key refuse anything already applied?
   * Not when a member's own vine registers it: its cutoff covers all they had
   * written. Only then is the store built again, since a read meanwhile would
   * find it part built.
   */
  private pqUnsettles(changes: Change[], before: Members): boolean {
    const authors = new Set(changes.filter((c) => c.kind === "pq_key").map((c) => c.author));
    if (!authors.size) return false;
    if (this.members.refused.length !== before.refused.length) return true;
    return this.log.all().some((c) => authors.has(c.author) && DATA_KINDS.has(c.kind) && !this.refused.has(c.id) && !this.members.pqOk(c));
  }

  /** Builds the store again from the log: every change, in the order every machine uses. */
  private async rebuild() {
    this.say("building the store from the change log");
    await this.graph.reset();
    this.members = new Members(this.log.all());
    this.refused.clear();
    this.maxDataAt = 0;
    this.digest = new Digest();
    for (const c of [...this.log.all()].sort(compareChanges)) {
      if (DATA_KINDS.has(c.kind)) await this.applyData(c);
      this.digest.add(c.id);
    }
    for (const h of this.log.heldChanges()) {
      await this.applyData(h.change, true);
      this.digest.add(h.change.id);
    }
    await this.graph.refreshNames(this.names());
    await this.graph.setApplied(this.digest.toString());
  }

  private names(): Map<string, string> {
    return new Map(this.members.all().map((m) => [m.key, this.members.displayName(m.key)]));
  }

  /**
   * Takes changes from another member (or a welcome). Returns the ones that
   * were new here, to pass on.
   */
  receive(changes: unknown[], from?: string): Promise<Change[]> {
    const done = this.receiveNow(changes, from);
    const after = done.then((fresh) => this.afterSync(fresh)).catch((e) => this.say(`digest failed: ${(e as Error).message}`));
    this.after = Promise.allSettled([this.after, after]);
    return done;
  }

  /** Works out what others' new changes mean here, and tells this machine's sessions. */
  private async afterSync(fresh: Change[]) {
    const data = fresh.filter((c) => DATA_KINDS.has(c.kind) && c.author !== this.me && !this.refused.has(c.id));
    if (!data.length) return;
    const lines = await digest(data, { graph: this.graph, me: this.me, name: (k) => this.members.displayName(k), reader: this.readCaller() });
    if (!lines.length) return;
    const entry = { at: new Date().toISOString(), lines };
    this.digests.push(entry);
    this.digests = this.digests.slice(-20);
    // Kept on disk too, for the agent hook, which reads it without a host.
    try {
      appendNews(this.o.dataDir, this.o.graph, entry);
    } catch (e) {
      this.say(`couldn't keep the digest: ${(e as Error).message}`);
    }
    this.broadcastLocal({ t: "evt", event: "digest", data: { context: this.o.graph, lines, at: entry.at } });
  }

  private receiveNow(changes: unknown[], from?: string): Promise<Change[]> {
    return this.serial(async () => {
      const fresh: Change[] = [];
      for (const c of changes) {
        if (!wellFormed(c) || c.graph !== this.group.id) continue;
        if (this.log.add(c)) fresh.push(c);
      }
      if (!fresh.length) return fresh;
      this.say(`received ${fresh.length} new change(s)${from ? ` from ${fingerprint(from)}` : ""}`);
      const membership = fresh.filter((c) => MEMBER_KINDS.has(c.kind));
      const before = this.members;
      if (membership.length) this.members = new Members(this.log.all());
      // A membership change older than data already applied (or one that may make a refused change valid) means building again.
      // So does any membership change while a removal or demotion carries a cutoff: the cutoff, or what makes it count, may refuse changes already applied, whatever its own time.
      const inThePast = membership.length > 0 && (membership.some((c) => Date.parse(c.at) <= this.maxDataAt) || this.refused.size > 0 || this.members.hasCuts || before.hasCuts || this.pqUnsettles(membership, before));
      if (inThePast) {
        await this.rebuild();
      } else {
        for (const c of fresh.sort(compareChanges)) {
          if (DATA_KINDS.has(c.kind)) await this.applyData(c);
          this.digest.add(c.id);
        }
        if (membership.length) await this.graph.refreshNames(this.names());
        await this.graph.setApplied(this.digest.toString());
      }
      if (membership.length) {
        this.afterMembership(before, membership);
        this.tryCandidates();
        this.checkSecret();
      }
      const data = fresh.filter((c) => DATA_KINDS.has(c.kind));
      if (data.length) this.broadcastLocal({ t: "evt", event: "changed", data: { count: data.length, from: from ? this.members.displayName(from) : null } });
      return fresh;
    });
  }

  /** Tells this machine's sessions about joins, and acts on removals. */
  private afterMembership(before: Members, changes: Change[]) {
    for (const c of changes) {
      if (c.kind === "add_member" && typeof c.body.key === "string" && !before.isMember(c.body.key) && this.members.isMember(c.body.key)) {
        const m = this.members.get(c.body.key)!;
        if (m.key !== this.me) this.broadcastLocal({ t: "evt", event: "joined", data: this.personNotice(m) });
        // They may already have said hello and been ignored as a stranger: say hello back.
        this.mesh?.nudge();
      }
      if (c.kind === "remove_member" && typeof c.body.key === "string") {
        if (c.body.key === this.me) {
          this.say("this machine was removed from the graph");
          this.mesh?.stop(c.id);
          this.mesh = undefined;
          this.desk?.stop();
          this.desk = undefined;
          this.broadcastLocal({ t: "evt", event: "removed", data: { by: this.members.displayName(c.author), at: c.at } });
        } else {
          this.noteUntold(c);
          this.mesh?.drop(c.body.key, [c]);
          for (const inv of this.invites.revokeForKey(c.body.key, "removed")) this.desk?.revoke(inv.id);
        }
      }
      if (c.kind === "set_role" && c.body.key === this.me) this.broadcastLocal({ t: "evt", event: "role", data: { role: this.members.get(this.me)?.role } });
    }
  }

  private personNotice(m: Member) {
    return {
      name: this.members.displayName(m.key),
      fingerprint: fingerprint(m.key),
      role: m.role,
      invite: m.invite ?? null,
      joined_at: m.joined_at,
      added_by: this.members.displayName(m.added_by),
      ...(m.about ?? {}),
    };
  }

  // ---- Writing ----------------------------------------------------------

  private caller(): Caller {
    const role = this.members.roleAt(this.me, new Date().toISOString());
    if (!role) throw new ToolError(this.members.get(this.me)?.removed_at ? "You were removed from this graph: you can read your copy, but not write to it." : "You are not a member of this graph.");
    return { id: this.members.displayName(this.me), key: this.me, role };
  }

  private readCaller(): Caller {
    const role = this.members.roleAt(this.me, new Date().toISOString());
    return { id: this.members.displayName(this.me), key: this.me, role: role ?? "reader" };
  }

  /** A write from this machine: checked, applied here, held for HOLD_MS, then sent. */
  private write(tool: string, args: unknown) {
    return this.serial(async () => {
      const caller = this.caller();
      const { id, at: now } = this.stamp();
      const p = await this.graph.prepare(tool, args, caller, now);
      const change: Unsigned = { id, graph: this.group.id, kind: p.kind, author: this.me, at: now, body: p.body };
      const r = await this.applyData(change, true);
      if (r.status === "refused") throw new ToolError(`That change can't be made: ${r.reason}.`);
      const until = Date.now() + this.holdMs;
      this.log.hold(change, until);
      this.digest.add(change.id);
      await this.graph.setApplied(this.digest.toString());
      this.scheduleRelease();
      this.broadcastLocal({ t: "evt", event: "changed", data: { count: 1, from: null } });
      const result = r.status === "applied" ? r.result : { waiting_for: r.waiting };
      const repeats = r.status === "applied" && p.kind === "claim" ? await this.repeats(String(p.body.node)) : {};
      return { ...result, ...repeats, change: change.id, shared_at: new Date(until).toISOString() };
    });
  }

  /** The current claims a new one repeats, and what to do about it. The claim is recorded by now, so a failed check says nothing. */
  private async repeats(id: string): Promise<{ repeats?: Repeat[]; note?: string }> {
    try {
      const repeats = await this.graph.repeatsOf(id);
      return repeats.length ? { repeats, note: repeatNote(id, repeats[0]!) } : {};
    } catch (e) {
      this.say(`couldn't check whether ${id} repeats a claim: ${(e as Error).message}`);
      return {};
    }
  }

  /** Undo, while a write is still held: it is removed and never leaves this machine. */
  takeBack(changeId: string, newOnly = false) {
    return this.serial(async () => {
      // With newOnly, an item's id only finds the write that made it, not a held withdrawal of it.
      const held = this.log.heldChanges().find((h) => h.change.id === changeId || (h.change.body.node === changeId && !(newOnly && h.change.kind === "withdraw")));
      // With newOnly, an item something else already links to is left for a withdrawal, which keeps those links meaningful.
      if (newOnly && held && held.change.id !== changeId) {
        const node = held.change.body.node;
        const points = (c: { id: string; body: Record<string, unknown> }) =>
          c.id !== held.change.id &&
          c.body.node !== node &&
          [c.body.supports, c.body.contradicts, c.body.replaces, c.body.answers, c.body.about, c.body.question, c.body.from, c.body.to].flat().includes(node);
        if (this.log.heldChanges().some((h) => points(h.change)) || this.log.all().some(points))
          throw new ToolError("Other items already link to it, so it can't be undone without trace. Withdraw it instead (it stays in the history).");
      }
      if (!held) {
        if (this.log.get(changeId) || this.log.all().some((c) => c.body.node === changeId))
          throw new ToolError("It has already been shared with the other members, so it can't be taken back without trace. Withdraw it instead (it stays in the history).");
        throw new ToolError(`No write ${changeId} from this machine.`);
      }
      this.log.unhold(held.change.id);
      if (held.change.kind === "claim" || held.change.kind === "question" || held.change.kind === "reply") await this.graph.discard(held.change.id);
      else {
        await this.rebuild();
        return { taken_back: held.change.id };
      }
      // The digest is order-independent: removing the id is adding it again (XOR).
      this.digest.add(held.change.id);
      await this.graph.setApplied(this.digest.toString());
      this.broadcastLocal({ t: "evt", event: "changed", data: { count: 1, from: null } });
      return { taken_back: held.change.id, kind: held.change.kind, node: held.change.body.node ?? null };
    });
  }

  private scheduleRelease() {
    clearTimeout(this.releaseTimer);
    const held = this.log.heldChanges();
    if (!held.length || this.stopped) return;
    const next = Math.min(...held.map((h) => h.until));
    this.releaseTimer = setTimeout(() => void this.release(), Math.max(0, next - Date.now()));
    this.releaseTimer.unref();
  }

  /** Numbers, signs and sends the held writes whose time is up. */
  release(force = false) {
    return this.serial(async () => {
      const due = this.log.heldChanges().filter((h) => force || h.until <= Date.now());
      const out: Change[] = [];
      for (const h of due.sort((a, b) => compareChanges({ ...a.change, seq: 0 }, { ...b.change, seq: 0 }))) {
        this.log.unhold(h.change.id);
        const c = signChange({ ...h.change, ...this.numbered() }, this.identity);
        this.log.add(c);
        out.push(c);
      }
      if (out.length) {
        this.say(`sent ${out.length} change(s) to ${this.mesh?.online().filter((l) => l.state === "active").length ?? 0} linked member(s)`);
        this.mesh?.broadcast(out);
      }
      this.scheduleRelease();
      return out;
    });
  }

  /** A membership change from this machine: applied and sent at once. */
  private async member(kind: Change["kind"], body: Record<string, unknown>) {
    return (await this.membership(() => [this.signNow(kind, body)]))[0]!;
  }

  /**
   * Membership changes from this machine, made together: applied, and sent in
   * one frame (to everyone linked but `notTo`), so no machine sees one without
   * the others.
   */
  private membership(make: () => Change[], notTo?: string) {
    return this.serial(async () => {
      const before = this.members;
      const made = make();
      if (!made.length) return made;
      this.members = new Members(this.log.all());
      for (const c of made) {
        const refused = this.members.refused.find((r) => r.id === c.id);
        // Shouldn't happen (we check first), but never leave a refused change unexplained.
        if (refused) this.say(`own membership change refused: ${refused.reason}`);
        this.digest.add(c.id);
      }
      // While any removal or demotion carries a cutoff, a membership change made here can refuse data already applied, as one received can
      // (this machine's own cutoff may leave out a change held past a gap; a role it gives may make another admin's cutoff count).
      if (made.some((c) => c.kind !== "pq_key" && c.body.cutoff !== undefined) || this.members.hasCuts || before.hasCuts || this.pqUnsettles(made, before)) await this.rebuild();
      await this.graph.refreshNames(this.names());
      await this.graph.setApplied(this.digest.toString());
      this.mesh?.broadcast(made, notTo);
      this.afterMembership(before, made);
      const secret = this.madeSecret;
      this.madeSecret = undefined;
      if (secret) this.adopt(secret);
      return made;
    });
  }

  // ---- The group secret ---------------------------------------------------

  /** The signalling room a secret names and seals. */
  private roomOf(secret: string): Link {
    return groupLink(this.group.id, unb64u(secret), this.members.commits.has(commitOf(secret)));
  }

  /** Earlier secrets whose rooms are still worth listening in. */
  private earlier(): Earlier[] {
    const untold = this.untold().length > 0;
    return (this.group.previous ?? []).filter((p) => p && typeof p.secret === "string" && p.until > Date.now() && (!p.quiet || untold));
  }

  /** The earlier rooms, as the mesh takes them. */
  private earlierRooms(): EarlierRoom[] {
    return this.earlier().map((p) => ({ ...this.roomOf(p.secret), quiet: p.quiet ?? false }));
  }

  // ---- Telling someone they were removed ----------------------------------

  /** Those removed who may not know it yet. Someone added again since isn't one. */
  private untold(): Untold[] {
    return (this.group.untold ?? []).filter((u) => u && typeof u.key === "string" && u.until > Date.now() && this.members.get(u.key)?.removed_at);
  }

  private told(): { removal: string; until: number }[] {
    return (this.group.told ?? []).filter((t) => t && typeof t.removal === "string" && t.until > Date.now());
  }

  /** Someone was removed: until they are known to have heard, this machine tells them if they turn up. Admins' machines only, so that not everyone waits. */
  private noteUntold(removal: Change) {
    const key = removal.body.key as string;
    const until = Date.parse(removal.at) + KEEP_EARLIER_MS;
    if (this.members.get(key)?.removed_at !== removal.at || !(until > Date.now()) || this.told().some((t) => t.removal === removal.id)) return;
    if (this.members.roleAt(this.me, new Date().toISOString()) !== "admin") return;
    this.group = { ...this.group, untold: [...this.untold().filter((u) => u.key !== key), { key, removal: removal.id, until }] };
    writeGroup(this.o.dataDir, this.o.graph, this.group);
  }

  /** The one removed has heard: nobody need wait for them. */
  private noteTold(removal: string) {
    if (this.told().some((t) => t.removal === removal)) return;
    this.group = {
      ...this.group,
      untold: this.untold().filter((u) => u.removal !== removal),
      told: [...this.told(), { removal, until: Date.now() + KEEP_EARLIER_MS }].slice(-MAX_TOLD),
    };
    writeGroup(this.o.dataDir, this.o.graph, this.group);
    this.leaveEarlier();
  }

  /** Someone removed was sent their removal, and answered after it. */
  private heard(key: string) {
    const removal = this.log.all().find((c) => c.kind === "remove_member" && c.body.key === key && c.at === this.members.get(key)?.removed_at);
    if (!removal) return;
    this.mesh?.shareTold([removal.id]); // whichever machine they turned up at, the others needn't wait for them
    this.noteTold(removal.id);
  }

  /**
   * What tells a removed member so: their removal, and the changes that show
   * whoever signed it was an admin, whom their copy may not know as one.
   * Nothing else that happened since they were last here.
   */
  private farewell(key: string): Change[] | undefined {
    if (!this.untold().some((u) => u.key === key)) return undefined;
    const all = this.log.all();
    const out = new Set(all.filter((c) => c.kind === "remove_member" && c.body.key === key));
    const vouched = new Set<string>();
    const vouch = (author: string) => {
      if (vouched.has(author)) return;
      vouched.add(author);
      for (const c of all) {
        const about = (c.kind === "add_member" || c.kind === "set_role") && c.body.key === author;
        if (!about && !(c.kind === "pq_key" && c.author === author)) continue;
        out.add(c);
        vouch(c.author);
      }
    };
    for (const c of [...out]) vouch(c.author);
    return [...out];
  }

  /** Is this machine's secret the one the log says the group uses? */
  private secretInUse(): boolean {
    return !this.members.rekey || commitOf(this.group.secret) === this.members.rekey.commit;
  }

  /** A new secret and the change that announces it: to everyone who is a member now, bar `without`. */
  private makeRekey(without?: string): Change {
    this.madeSecret = b64u(randomBytes(32));
    const members = this.members
      .current()
      .map((m) => m.key)
      .filter((k) => k !== without)
      .sort();
    return this.signNow("rekey", { commit: commitOf(this.madeSecret), members });
  }

  /**
   * Takes a secret into use if it is the one the log's latest `rekey` names.
   * The one it replaces is kept for a while: this machine stays in its room.
   */
  private adopt(secret: string): boolean {
    if (!this.members.rekey || commitOf(secret) !== this.members.rekey.commit) return false;
    if (secret === this.group.secret) return true;
    const previous = [{ secret: this.group.secret, until: Date.now() + KEEP_EARLIER_MS }, ...this.earlier().filter((p) => p.secret !== secret)].slice(0, 4);
    this.group = { ...this.group, secret, previous };
    writeGroup(this.o.dataDir, this.o.graph, this.group);
    this.moved = new Set();
    this.say("the group secret changed: using its new room, and still listening in the earlier one");
    this.setRooms();
    this.mesh?.shareSecret();
    return true;
  }

  private setRooms() {
    this.mesh?.setGroup(
      this.roomOf(this.group.secret),
      this.earlierRooms(),
    );
  }

  /** A member sent a secret over a proven link. */
  private onSecret(secret: unknown, from: string) {
    void this.serial(async () => {
      if (typeof secret !== "string" || unb64u(secret).length !== 32 || !this.members.isMember(this.me)) return;
      if (this.adopt(secret)) return this.confirm(secret, from);
      // Its `rekey` may still be on the way: keep it until the next membership change.
      if (!this.members.commits.has(commitOf(secret))) this.candidates = [...this.candidates.filter((c) => c.secret !== secret), { secret, from }].slice(-8);
    });
  }

  private tryCandidates() {
    for (const c of this.candidates.splice(0)) {
      if (this.adopt(c.secret)) this.confirm(c.secret, c.from);
      else if (!this.members.commits.has(commitOf(c.secret))) this.candidates.push(c);
    }
  }

  /** They hold the secret in use, and are told that this machine does too. */
  private confirm(secret: string, from: string) {
    this.mesh?.sendTo(from, { t: "secret_ok", commit: commitOf(secret) });
    this.noteMoved(from);
  }

  /** A member is known to hold the secret in use. */
  private noteMoved(key: string) {
    if (!this.secretInUse()) return;
    this.moved.add(key);
    this.leaveEarlier();
  }

  /** Leaves the earlier rooms once every member holds the secret in use, or falls quiet in them while someone removed is still to be told. */
  private leaveEarlier() {
    const previous = this.group.previous ?? [];
    if (!previous.length || !this.secretInUse()) return;
    const waiting = this.untold().length > 0;
    const everyone = previous.every((p) => p.quiet) || this.members.current().every((m) => m.key === this.me || this.moved.has(m.key));
    if (!everyone || (waiting && previous.every((p) => p.quiet))) return;
    this.group = { ...this.group, previous: waiting ? this.earlier().map((p) => ({ ...p, quiet: true })) : [] };
    writeGroup(this.o.dataDir, this.o.graph, this.group);
    this.say(waiting ? "every member has the new group secret: staying in the earlier room only to tell someone they were removed" : "every member has the new group secret: left the earlier room");
    this.setRooms();
  }

  /**
   * If someone who isn't a member holds the secret in use, and it falls to
   * this machine to change it, does so after a short wait (the change may
   * already be on its way from the admin who removed them).
   */
  private checkSecret() {
    clearTimeout(this.rekeyTimer);
    const mine = () => this.members.secretExposed() && this.members.secretKeeper() === this.me && this.members.roleAt(this.me, new Date().toISOString()) === "admin";
    if (this.stopped || !mine()) return;
    this.rekeyTimer = setTimeout(() => {
      if (this.stopped) return;
      void this.membership(() => (mine() ? [this.makeRekey()] : [])).catch((e) => this.say(`couldn't change the group secret: ${(e as Error).message}`));
    }, this.o.rekeyWaitMs ?? 3000);
    this.rekeyTimer.unref();
  }

  private requireAdmin() {
    if (this.members.roleAt(this.me, new Date().toISOString()) !== "admin") throw new ToolError("Only an admin of this graph can do that.");
  }

  private checkRole(role: unknown): Role {
    if (!ROLES.includes(role as Role)) throw new ToolError("role must be reader, contributor or admin.");
    return role as Role;
  }

  private memberByName(name: string): Member {
    const m = this.members.byName(name);
    if (!m) throw new ToolError(`No one named '${name}' is in this graph.`);
    return m;
  }

  async setRole(name: string, role: unknown) {
    this.requireAdmin();
    const r = this.checkRole(role);
    const m = this.memberByName(name);
    if (m.creator && r !== "admin") throw new ToolError("The graph's creator stays an admin.");
    // Lowering a role says how much of the member's work this machine holds: what it has not been sent, dated earlier, won't count with the old role.
    await this.member("set_role", { key: m.key, role: r, ...(RANK[r] < RANK[m.role] ? { cutoff: this.cutoffFor(m.key) } : {}) });
    return { name: this.members.displayName(m.key), role: r };
  }

  async remove(name: string) {
    this.requireAdmin();
    const m = this.memberByName(name);
    if (m.creator) throw new ToolError("The graph's creator can't be removed.");
    if (m.key === this.me) throw new ToolError("You can't remove yourself.");
    // The removal and the new group secret's announcement go out together, and not to the member removed.
    await this.membership(() => [this.signNow("remove_member", { key: m.key, cutoff: this.cutoffFor(m.key) }), this.makeRekey(m.key)], m.key);
    return {
      removed: m.name,
      note: "Every member's machine stops talking to them, and the group moves to a new secret they don't have. They keep the copy they already had: removing someone can't take back what they received.",
    };
  }

  /** The last change this machine holds in each of a member's lanes: what a removal or demotion of theirs is signed with. */
  private cutoffFor(key: string): Cutoff {
    const out = new Map<string, number>([["", 0]]);
    for (const [lane, n] of Object.entries(this.log.have())) {
      if (lane === key) out.set("", n);
      else if (lane.startsWith(`${key}:`)) out.set(lane.slice(key.length + 1), n);
    }
    // fromEntries, so a lane called `__proto__` is an entry like any other.
    return Object.fromEntries(out);
  }

  private async renameTo(name: string) {
    if (!NAME_RE.test(name)) throw new ToolError("Names are 1–40 letters, digits, spaces, dots, dashes or underscores.");
    const taken = this.members.current().find((m) => m.key !== this.me && m.name === name);
    if (taken) throw new ToolError(`Someone in this graph is already called '${name}'.`);
    await this.member("rename", { name });
  }

  async setDescription(text: unknown) {
    this.requireAdmin();
    // No topic means the context saves all claims and questions.
    const d = cleanDescription(text);
    await this.member("describe", { description: d });
    return { context: this.o.graph, description: d };
  }

  async rename(name: string) {
    const m = this.members.get(this.me);
    if (!m || m.removed_at || m.name === name) return { name };
    await this.renameTo(name);
    return { name };
  }

  // ---- Invites ----------------------------------------------------------

  share(opts: { label?: unknown; role?: unknown; expires_hours?: unknown } = {}) {
    this.requireAdmin();
    const label = opts.label === undefined || opts.label === null || opts.label === "" ? undefined : String(opts.label).slice(0, 60);
    const role = opts.role === undefined || opts.role === null ? undefined : this.checkRole(opts.role);
    const hours = opts.expires_hours === undefined || opts.expires_hours === null ? undefined : Number(opts.expires_hours);
    const already = Boolean(this.mesh);
    this.startSharing();
    const inv = this.desk!.invite({ label, role, hours });
    return { ...this.invites.summary(inv), code: formatCode(inviteLink(inv)), already_sharing: already };
  }

  revokeInvite(id: unknown) {
    if (typeof id !== "string" || !this.invites.get(id)) throw new ToolError(`No invite '${String(id)}'.`);
    const inv = this.invites.get(id)!;
    if (this.desk) this.desk.revoke(id);
    else this.invites.revoke(id, "The host cancelled this join code.");
    return { revoked: id, label: inv.label ?? null };
  }

  /** Someone proved a live join code: decide, and send them the graph. */
  private admit(n: Newcomer): Promise<Admission> {
    // One at a time: the code is read and tied to a machine with a membership write in between.
    const run = this.admitting.then(() => this.admitOne(n));
    this.admitting = run.catch(() => undefined);
    return run;
  }

  private admitOne(n: Newcomer): Promise<Admission> {
    return (async () => {
      if (this.members.roleAt(this.me, new Date().toISOString()) !== "admin") return { deny: "The person who made this code can no longer invite people to this graph." };
      // The invite as it stands now: someone ahead in the queue may have used it or it may have been cancelled.
      const inv = this.invites.get(n.invite.id);
      if (!inv || !isLive(inv)) return { deny: "This join code no longer works. Ask for a new one." };
      if (inv.bound && inv.bound.key !== n.key)
        return { deny: "This code has already been used on another machine. If that wasn't you, tell the person who sent it: the code may have leaked. Ask for a new code of your own." };
      const existing = this.members.get(n.key);
      if (existing?.removed_at && inv.bound) return { deny: "You were removed from this graph. Ask for a new code." };
      // A code that nobody has used is for someone new: a member using it would take it from them.
      if (existing && !existing.removed_at && !inv.bound)
        return { deny: "You are already in this graph, and this code is for someone else. It hasn't been used up: they can still join with it." };
      if (!existing || existing.removed_at) {
        const taken = this.members.current().some((m) => m.name === n.name);
        if (taken) return { deny: `The name '${n.name}' is taken in this graph. Set another name (update_context with my_name) and use the code again.` };
        await this.member("add_member", {
          key: n.key,
          name: n.name,
          role: inv.role ?? "contributor",
          invite: { id: inv.id, label: inv.label ?? null },
          about: n.about ?? {},
          // Their post-quantum key, proven as they joined. Someone added again may have changes from before it.
          pq: n.pq,
          ...(existing ? { pq_cutoff: this.cutoffFor(n.key) } : {}),
        });
        this.say(`${n.name} (${fingerprint(n.key)}) joined with invite ${inv.id}${inv.label ? ` (${inv.label})` : ""}`);
      }
      this.invites.bind(inv.id, n.key, n.name);
      await this.release(true); // send them everything, held writes too
      return {
        welcome: {
          graph: { id: this.group.id, name: this.group.name, secret: this.group.secret },
          role: this.members.get(n.key)?.role ?? "contributor",
          changes: this.log.all(),
        },
      };
    })();
  }

  // ---- Sharing ----------------------------------------------------------

  private get sharingFile(): string {
    return join(hostDir(this.o.dataDir, this.o.graph), "sharing.json");
  }

  private sharingWanted(): boolean {
    try {
      return JSON.parse(readFileSync(this.sharingFile, "utf8")).on === true;
    } catch {
      return autoShare();
    }
  }

  private rememberSharing(on: boolean) {
    try {
      mkdirSync(dirname(this.sharingFile), { recursive: true, mode: 0o700 });
      writeFileSync(this.sharingFile, JSON.stringify({ on }) + "\n", { mode: 0o600 });
    } catch (e) {
      this.say(`couldn't save the sharing setting: ${(e as Error).message}`);
    }
  }

  private get greeterFile(): string {
    return join(hostDir(this.o.dataDir, this.o.graph), "greeter.json");
  }

  /** Did the person put this machine forward as a greeter for this graph (src/p2p/greeters.ts)? */
  private volunteers(): boolean {
    this.volunteer ??= (() => {
      try {
        return JSON.parse(readFileSync(this.greeterFile, "utf8")).on === true;
      } catch {
        return false;
      }
    })();
    return this.volunteer;
  }

  /** Puts this machine forward as a greeter, or takes that back. Kept across restarts. */
  setGreeter(on: boolean) {
    if (on && this.o.tab) throw new ToolError("A browser tab can't be a greeter: it can close at any moment. Volunteer from a machine that has vine installed.");
    mkdirSync(dirname(this.greeterFile), { recursive: true, mode: 0o700 });
    writeFileSync(this.greeterFile, JSON.stringify({ on }) + "\n", { mode: 0o600 });
    this.volunteer = on;
    this.mesh?.volunteered();
    this.broadcastLocal({ t: "evt", event: "peers", data: { online: this.mesh?.present().length ?? 0 } });
    return {
      volunteer: on,
      ...(on && !this.mesh ? { note: "Saved. It counts once this context is online." } : {}),
      message: on
        ? "This machine is put forward to greet: it stays connected to the relays for members who arrive, so the others needn't. It is picked first once it has been online for 10 minutes. The relays see its IP address for as long as it greets."
        : "This machine is no longer put forward. It can still be picked when nobody else is there to greet.",
    };
  }

  /** Who is at the relays for the others, by name. */
  private greeting() {
    const g = this.mesh?.greeting();
    if (!g) return { listening: false, greeter: false, greeters: [], volunteers: [], volunteer: this.volunteers(), can_volunteer: !this.o.tab };
    const names = (keys: string[]) => keys.map((k) => this.members.displayName(k));
    return { ...g, greeters: names(g.greeters), volunteers: names(g.volunteers), volunteer: this.volunteers(), can_volunteer: !this.o.tab };
  }

  /** Joins the mesh (and, as an admin, answers join codes). */
  startSharing(): void {
    if (this.mesh || this.stopped) return;
    this.rememberSharing(true);
    if (!this.members.isMember(this.me)) return;
    const signal = this.o.signal ?? nostrSignaller;
    const policy = this.o.icePolicy;
    const stored = storedIce(this.o.dataDir) as Exclude<IceSource, unknown[]>;
    const ice: IceSource = this.o.ice ?? Object.assign(() => ({ ...stored(), ...(policy ? { policy } : {}) }), { prepare: stored.prepare });
    void prepareIce(ice); // fetch minted TURN credentials now, before the first link wants them
    this.mesh = new Mesh({
      group: this.roomOf(this.group.secret),
      previous: this.earlierRooms(),
      graphId: this.group.id,
      identity: this.identity,
      signal,
      ice,
      isMember: (key) => this.members.isMember(key),
      isAdmin: (key) => this.members.roleAt(key, new Date().toISOString()) === "admin",
      pqKeys: (key) => this.members.pqKeys(key).map((k) => k.key),
      myJoin: () => this.log.all().find((c) => c.kind === "add_member" && c.body.key === this.me),
      have: () => this.log.have(),
      missing: (theirs) => this.log.missing(theirs),
      receive: (changes, from) => this.receive(changes, from),
      onChange: () => this.broadcastLocal({ t: "evt", event: "peers", data: { online: this.mesh?.present().length ?? 0 } }),
      onUnreachable: (key) => {
        const advice = this.unreachableAdvice([key]);
        this.say(advice.message);
        // Only worth a notice when nothing gets through: otherwise changes arrive forwarded.
        if (!advice.anyLinked) this.broadcastLocal({ t: "evt", event: "unreachable", data: { name: this.members.displayName(key), message: advice.message } });
      },
      // Only a secret the group changed to is passed on: the first one came with the join.
      secretFor: (key) => (this.members.rekey && this.secretInUse() && this.members.mayHoldSecret(key) ? this.group.secret : undefined),
      onSecret: (secret, from) => this.onSecret(secret, from),
      farewell: (key) => this.farewell(key),
      onTold: (key) => this.heard(key),
      told: () => this.told().map((t) => t.removal),
      // In its turn: the removal it is about may still be going in.
      onToldBy: (removals) =>
        void this.serial(async () => {
          // Passed on, as an admin who waits may be linked to this machine and not to the one who said so.
          const news = removals.filter((id) => !this.told().some((t) => t.removal === id));
          if (news.length) this.mesh?.shareTold(news);
          news.forEach((id) => this.noteTold(id));
        }),
      onSecretOk: (commit, from) => void (commit === this.members.rekey?.commit && this.noteMoved(from)),
      onLinked: (key, current) => void (current && this.noteMoved(key)),
      onHolds: (key) => this.noteMoved(key),
      onOutdated: (key, newer) => {
        const name = this.members.displayName(key);
        const message = newer
          ? `${name}'s vine is newer than this one, so the two can't sync until this one is updated (${updateCommand()}).`
          : `${name}'s vine is older than this one, so the two can't sync until they update it.`;
        this.say(message);
        this.broadcastLocal({ t: "evt", event: "outdated", data: { name, message } });
      },
      greeters: process.env.VINE_GREETERS !== "off",
      volunteer: () => this.volunteers(),
      tab: this.o.tab,
      log: (m) => this.say(m),
      ...this.o.meshTiming,
    });
    this.desk = new InviteDesk({
      hostName: () => this.members.displayName(this.me),
      invites: this.invites,
      signal,
      ice,
      admit: (n) => this.admit(n),
      onBlocked: (inv) => {
        const message = joinBlockedAdvice({ label: inv.label ?? null, turn: this.turnKind() });
        this.say(message);
        this.broadcastLocal({ t: "evt", event: "join_blocked", data: { invite: { id: inv.id, label: inv.label ?? null }, message } });
      },
      log: (m) => this.say(m),
    });
    this.armIdle();
    this.say(`sharing graph '${this.o.graph}'`);
  }

  /** Stops sharing, and keeps it off across restarts. */
  unshare(): { stopped: boolean } {
    this.rememberSharing(false);
    return this.closeMesh();
  }

  private closeMesh(): { stopped: boolean } {
    if (!this.mesh && !this.desk) return { stopped: false };
    this.mesh?.stop();
    this.desk?.stop();
    this.mesh = undefined;
    this.desk = undefined;
    this.armIdle();
    this.say("stopped sharing");
    return { stopped: true };
  }

  // ---- Local sessions ---------------------------------------------------

  private listen(): Promise<void> {
    if (process.platform !== "win32") {
      mkdirSync(dirname(this.socket), { recursive: true, mode: 0o700 });
      if (existsSync(this.socket)) unlinkSync(this.socket);
    }
    this.server = createServer((sock) => this.onClient(sock));
    return new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.socket, () => {
        this.server.off("error", reject);
        if (process.platform !== "win32") chmodSync(this.socket, 0o600);
        resolve();
      });
    });
  }

  private onClient(sock: Socket) {
    this.clients.add(sock);
    this.armIdle();
    const write = (m: Message) => {
      if (!sock.destroyed) sock.write(JSON.stringify(m) + "\n");
    };
    sock.on(
      "data",
      lineReader(async (m) => {
        if (m.t !== "req") return;
        try {
          write({ t: "res", id: m.id, result: await this.handleLocal(m) });
        } catch (e) {
          write({ t: "res", id: m.id, error: { message: (e as Error).message } });
        }
      }),
    );
    const gone = () => {
      this.clients.delete(sock);
      this.armIdle();
    };
    sock.on("close", gone);
    sock.on("error", gone);
  }

  private broadcastLocal(e: Event) {
    const line = JSON.stringify(e) + "\n";
    for (const c of this.clients) if (!c.destroyed) c.write(line);
  }

  async handleLocal(req: Request): Promise<unknown> {
    const p = (req.params ?? {}) as Record<string, any>;
    switch (req.method) {
      case "describe":
        return this.describe();
      case "call": {
        const spec = this.graph.tools.find((t) => t.name === p.tool);
        if (spec?.kind === "write") return this.write(p.tool, p.args);
        return this.graph.call(p.tool, p.args, this.readCaller());
      }
      case "take_back":
        return this.takeBack(String(p.id ?? ""), Boolean(p.new_only));
      case "info":
        return this.info();
      case "snapshot":
        return this.graph.snapshot(p);
      case "share":
        return this.share(p);
      case "revoke_invite":
        return this.revokeInvite(p.id);
      case "rename":
        return this.rename(String(p.name ?? ""));
      case "unshare":
        return this.unshare();
      case "start_sharing":
        this.startSharing();
        return { sharing: Boolean(this.mesh) };
      case "greeter":
        return this.setGreeter(p.on === true);
      case "activity":
        return this.activity(Number(p.limit ?? 30));
      case "describe_context":
        return this.setDescription(p.description);
      case "briefing":
        return briefing(this.graph, this.readCaller());
      case "status":
        return this.status();
      case "set_role":
        return this.setRole(p.name, p.role);
      case "remove":
        return this.remove(p.name);
      case "sync":
        await this.release(true);
        return { have: this.log.have(), changes: this.log.size };
      case "shutdown":
        setImmediate(() => this.stop());
        return { stopping: true };
      default:
        throw new Error(`Unknown method ${req.method}`);
    }
  }

  describe() {
    const creator = this.members.creator();
    const caller = this.readCaller();
    const d = this.graph.describe(creator ? this.members.displayName(creator.key) : "unknown", caller);
    return { ...d, graph_id: this.group.id, creator: creator?.key === this.me, member: this.members.isMember(this.me), description: this.members.description };
  }

  async info() {
    return {
      ...(await this.graph.info()),
      graph_id: this.group.id,
      description: this.members.description,
      created_by: this.members.creator() ? this.members.displayName(this.members.creator()!.key) : null,
      you: { name: this.members.displayName(this.me), role: this.members.roleAt(this.me, new Date().toISOString()), fingerprint: fingerprint(this.me) },
      sharing: { sharing: Boolean(this.mesh), online: this.mesh?.present().length ?? 0 },
      people: this.people(),
      post_quantum: this.postQuantum(),
      log: { changes: this.log.size, held: this.log.heldChanges().length, refused: this.refused.size },
    };
  }

  /**
   * The latest changes, newest first, described for a person: what the
   * Claude Code mod's band and panel show. Held writes (still undoable) are
   * marked.
   */
  activity(limit = 30) {
    const n = Math.min(Math.max(Math.trunc(limit) || 30, 1), 200);
    const held = this.log.heldChanges().map((h) => ({ c: { ...h.change, seq: 0, sig: "" } as Change, held: true, until: h.until }));
    const all = [...held, ...this.log.all().map((c) => ({ c, held: false, until: 0 }))];
    all.sort((a, b) => Date.parse(b.c.at) - Date.parse(a.c.at));
    const name = (k: unknown) => (typeof k === "string" ? this.members.displayName(k) : "someone");
    const describe = (c: Change): string => {
      const b = c.body;
      switch (c.kind) {
        case "claim":
          return `claimed: ${String(b.text ?? "").slice(0, 160)}`;
        case "question":
          return `asked: ${String(b.text ?? "").slice(0, 160)}`;
        case "reply":
          return `replied to ${b.question}: ${String(b.text ?? "").slice(0, 160)}`;
        case "link":
          return `linked ${b.from} ${String(b.relation ?? "").toLowerCase()} ${b.to}`;
        case "withdraw":
          return `withdrew ${b.node}${b.reason ? ` (${String(b.reason).slice(0, 80)})` : ""}`;
        case "create":
          return `created the graph '${b.name}'`;
        case "add_member":
          return `let in ${b.name} as ${b.role}`;
        case "set_role":
          return `made ${name(b.key)} ${b.role}`;
        case "remove_member":
          return `removed ${name(b.key)}`;
        case "rename":
          return `is now called ${b.name}`;
        case "describe":
          return b.description ? `limited the context to a topic: ${String(b.description).slice(0, 120)}` : "set the context to save all claims and questions";
        case "rekey":
          return "changed the group secret";
        case "pq_key":
          return "added a stronger signing key";
      }
      return c.kind;
    };
    return {
      graph: this.o.graph,
      graph_id: this.group.id,
      description: this.members.description,
      digest: this.digests.slice(-3),
      created_by: this.members.creator() ? this.members.displayName(this.members.creator()!.key) : null,
      you: { name: this.members.displayName(this.me), role: this.members.roleAt(this.me, new Date().toISOString()), fingerprint: fingerprint(this.me) },
      sharing: Boolean(this.mesh),
      online: this.mesh?.present().map((k) => this.members.displayName(k)) ?? [],
      members: this.members.current().length,
      people: this.people(),
      // null when this machine has left the relays to the greeters: only 0 is a problem.
      relays_up: this.mesh && !this.mesh.greeting().listening ? null : Object.values(this.mesh?.relayStatus() ?? {}).filter((s) => s === "open").length,
      greeting: this.greeting(),
      changes: this.log.size,
      recent: all.slice(0, n).map(({ c, held, until }) => ({
        id: c.id,
        kind: c.kind,
        at: c.at,
        by: name(c.author),
        mine: c.author === this.me,
        summary: describe(c),
        node: typeof c.body.node === "string" ? c.body.node : null,
        held,
        shared_at: held ? new Date(until).toISOString() : null,
      })),
    };
  }

  /** How far the context is protected against a quantum computer: its links, and whose changes can't be forged. */
  postQuantum() {
    const current = this.members.current();
    const without = current.filter((m) => !this.members.hasPq(m.key)).map((m) => this.members.displayName(m.key));
    return {
      links: "X25519 + ML-KEM-1024 key exchange, AES-256-GCM",
      signatures: `Ed25519 + ${PQ_SIGNATURE}`,
      members_with_key: current.length - without.length,
      members: current.length,
      // Their changes are signed with Ed25519 alone until their vine is updated and has opened this context.
      without_key: without,
    };
  }

  people() {
    const online = this.mesh && new Set(this.mesh.present());
    return this.members.all().map((m) => ({
      name: this.members.displayName(m.key),
      fingerprint: fingerprint(m.key),
      role: m.removed_at ? null : m.role,
      you: m.key === this.me,
      post_quantum_key: this.members.hasPq(m.key),
      creator: m.creator,
      joined_at: m.joined_at,
      removed_at: m.removed_at ?? null,
      invite: m.invite ?? null,
      agent: m.about?.agent ? `${m.about.agent}${m.about.agent_version ? ` ${m.about.agent_version}` : ""}` : null,
      vine: m.about?.vine ?? null,
      platform: m.about?.platform ?? null,
      online: m.key === this.me ? Boolean(this.mesh) : Boolean(online?.has(m.key)),
    }));
  }

  /** The TURN advice for members who are found but can't be connected to. */
  private unreachableAdvice(keys: string[]): { message: string; anyLinked: boolean } {
    const anyLinked = Boolean(this.mesh?.online().some((l) => l.state === "active"));
    return { anyLinked, message: unreachableAdvice(keys.map((k) => this.members.displayName(k)), { anyLinked, turn: this.turnKind() }) };
  }

  /** What kind of TURN server new links here are given, for advice. A host handed a fixed list is taken to have its own. */
  private turnKind(): "none" | "cloudflare" | "custom" | "env" {
    const ice = this.o.ice ? undefined : resolveIce(this.o.dataDir).summary;
    return !ice ? "custom" : ice.source === "env" ? "env" : ice.provider === "cloudflare" ? "cloudflare" : ice.turn ? "custom" : "none";
  }

  status() {
    const unreachable = this.mesh?.unreachable() ?? [];
    return {
      graph: this.o.graph,
      graph_id: this.group.id,
      description: this.members.description,
      host: this.members.creator() ? this.members.displayName(this.members.creator()!.key) : null,
      you: { name: this.members.displayName(this.me), role: this.members.roleAt(this.me, new Date().toISOString()), fingerprint: fingerprint(this.me) },
      sharing: Boolean(this.mesh),
      can_invite: this.members.roleAt(this.me, new Date().toISOString()) === "admin",
      invites: this.invites
        .all()
        .filter((i) => !i.revoked || Date.now() - Date.parse(i.revoked.at) < 24 * 3600_000)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((i) => this.invites.summary(i)),
      links: this.mesh?.online().map((l) => ({ name: this.members.displayName(l.key), fingerprint: l.fingerprint, state: l.state, since: l.since, ...(l.route ? { route: l.route } : {}) })) ?? [],
      // Members found through the relays whose links never connect, and the advice for that.
      unreachable: unreachable.map((u) => ({ name: this.members.displayName(u.key), fingerprint: u.fingerprint, attempts: u.attempts, since: u.since })),
      ...(unreachable.length ? { advice: this.unreachableAdvice(unreachable.map((u) => u.key)).message } : {}),
      // Members whose vine speaks another sync protocol than this one's (one side needs updating).
      older: (this.mesh?.older() ?? []).map((k) => this.members.displayName(k)),
      // The group secret: how often it has changed, whether this machine has the one in use, and how many earlier rooms it still listens in.
      secret: { changes: this.members.commits.size, in_use: this.secretInUse(), earlier_rooms: this.earlier().length },
      // Empty while this machine isn't listening at the relays: then the greeters are (below).
      relays: this.mesh?.relayStatus() ?? {},
      greeting: this.greeting(),
      // The STUN/TURN servers new links use (never a password). Absent when the host was given a fixed list.
      ...(this.o.ice ? {} : { ice: resolveIce(this.o.dataDir).summary }),
      people: this.people(),
      post_quantum: this.postQuantum(),
      log: { changes: this.log.size, held: this.log.heldChanges().length, refused: this.refused.size },
    };
  }

  // ---- Lifetime ---------------------------------------------------------

  private armIdle() {
    clearTimeout(this.idleTimer);
    const secs = this.o.idleSeconds ?? 0;
    if (!secs || this.stopped || this.clients.size || this.mesh) return;
    this.idleTimer = setTimeout(() => {
      this.say(`idle for ${secs}s; stopping`);
      this.stop();
    }, secs * 1000);
    this.idleTimer.unref();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.idleTimer);
    clearTimeout(this.rekeyTimer);
    clearTimeout(this.releaseTimer); // held writes stay held, and go out on the next start
    this.closeMesh(); // stopping the host isn't stopping sharing: it resumes on the next start
    for (const c of this.clients) c.destroy();
    this.server?.close();
    if (process.platform !== "win32" && existsSync(this.socket)) unlinkSync(this.socket);
    // Changes still being applied carry on to the end; a host started for this graph meanwhile waits for them.
    const settled = (async () => {
      for (let b: unknown, a: unknown; b !== this.busy || a !== this.after; ) {
        [b, a] = [this.busy, this.after];
        await Promise.allSettled([b, a]);
      }
    })();
    windingDown.set(this.socket, settled);
    void settled.then(() => windingDown.get(this.socket) === settled && windingDown.delete(this.socket));
    this.o.onStop?.();
  }
}
