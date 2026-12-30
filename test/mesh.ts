// Meshes in one process for the tests: real WebRTC, a pretend relay each
// machine can be cut off from, and changes that are only texts.

import { EventEmitter } from "node:events";
import { loadIdentity, type Identity } from "../src/core/identity.js";
import { Mesh, groupLink, type MeshOptions } from "../src/p2p/mesh.js";
import { roomKeys, type Link } from "../src/p2p/link.js";
import { memorySignaller, type SignalFactory } from "../src/p2p/signal.js";
import { tempDir } from "./helpers.js";

export const waitFor = async (cond: () => boolean, what = "it", ms = 20_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
};
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Peer {
  name: string;
  identity: Identity;
  key: string;
  mesh: Mesh;
  /** The topics it is listening on at the relay now. */
  listening: Set<string>;
  /** Everything it was sent by the relay, and sent through it. */
  relayed: { in: any[]; out: any[] };
  said: string[];
  /** What it holds: texts, by id. */
  held: Map<string, any>;
  write(text: string): void;
  /** On the relays? In the room given, or any. */
  onRelay(link?: Link): boolean;
}

export class Net {
  readonly bus = memorySignaller(new EventEmitter());
  readonly members = new Set<string>();
  readonly peers: Peer[] = [];
  readonly group: Link;

  constructor(
    readonly graphId: string,
    readonly timing: Partial<MeshOptions> = {},
  ) {
    this.group = groupLink(graphId, Buffer.alloc(32, 9));
  }

  /** Lets a member in without starting their machine. */
  admit(name: string): Identity {
    const identity = loadIdentity(tempDir(), name);
    this.members.add(identity.publicKey);
    return identity;
  }

  start(identity: Identity, extra: Partial<MeshOptions> = {}, gate: (dir: "in" | "out", m: any) => boolean = () => true): Peer {
    const p = { name: identity.name, identity, key: identity.publicKey, listening: new Set(), relayed: { in: [], out: [] }, said: [], held: new Map() } as unknown as Peer;
    const signal: SignalFactory = (link, onMessage) => {
      const { tag } = roomKeys(link);
      p.listening.add(tag);
      const s = this.bus(link, (m) => {
        if (m?.from === (p.mesh as any)?.me || !gate("in", m)) return;
        p.relayed.in.push(m);
        onMessage(m);
      });
      return {
        send: async (m) => {
          if (!gate("out", m)) return true;
          p.relayed.out.push(m);
          return s.send(m);
        },
        close: () => {
          p.listening.delete(tag);
          s.close();
        },
      };
    };
    const seqs = () => Object.fromEntries([...p.held.keys()].map((id) => [id, 1]));
    p.mesh = new Mesh({
      group: this.group,
      graphId: this.graphId,
      identity,
      signal,
      ice: [],
      isMember: (k) => this.members.has(k),
      pqKeys: () => [],
      myJoin: () => undefined,
      have: seqs,
      missing: (theirs) => [...p.held.values()].filter((c) => !theirs[c.id]),
      receive: async (changes) => {
        const fresh = changes.filter((c) => !p.held.has(c.id));
        for (const c of fresh) p.held.set(c.id, c);
        return fresh;
      },
      log: (m) => {
        p.said.push(m);
        if (process.env.VINE_TEST_LOG) console.log(`${Date.now() % 100000} ${p.name}: ${m}`);
      },
      pingMs: 500,
      helloMs: 300,
      beatMs: 300,
      ...this.timing,
      ...extra,
    });
    p.write = (text) => {
      const c = { id: `${p.name}:${text}`, text } as any;
      p.held.set(c.id, c);
      p.mesh.broadcast([c]);
    };
    p.onRelay = (link) => (link ? p.listening.has(roomKeys(link).tag) : p.listening.size > 0);
    this.peers.push(p);
    return p;
  }

  join(name: string, extra?: Partial<MeshOptions>): Peer {
    return this.start(this.admit(name), extra);
  }

  linked(a: Peer, b: Peer): boolean {
    return a.mesh.isOnline(b.key) && b.mesh.isOnline(a.key);
  }

  stop(): void {
    for (const p of this.peers) p.mesh.stop();
  }
}
