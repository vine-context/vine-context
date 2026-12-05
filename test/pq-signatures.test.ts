// Post-quantum signatures: every identity has an ML-DSA-87 key beside its
// Ed25519 one, and once a graph holds a member's, a change of theirs counts
// only with its signature. So someone who can forge Ed25519 can't sign as them.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { signChange, uuidv7, wellFormed, type Change, type Kind } from "../src/core/changes.js";
import { PQ_SIG_LEN, isPqKey, loadIdentity, verifyPqSignature, type Identity } from "../src/core/identity.js";
import { Members } from "../src/core/members.js";
import { tempDir } from "./helpers.js";

const person = (name: string): Identity => loadIdentity(tempDir(), name);

/** The same Ed25519 key with another ML-DSA key: what someone who could forge the first would hold. */
function forger(of: Identity): Identity {
  const dir = tempDir();
  const real = JSON.parse(readFileSync(join(dirOf.get(of)!, "identity.json"), "utf8"));
  writeFileSync(join(dir, "identity.json"), JSON.stringify({ publicKey: real.publicKey, privateKey: real.privateKey }));
  return loadIdentity(dir, of.name);
}
const dirOf = new Map<Identity, string>();
function kept(name: string): Identity {
  const dir = tempDir();
  const id = loadIdentity(dir, name);
  dirOf.set(id, dir);
  return id;
}

let clock = Date.parse("2026-12-01T00:00:00Z");
const seqs = new Map<string, number>();
function change(graph: string | undefined, kind: Kind, by: Identity, body: Record<string, unknown>, o: { lane?: string; seq?: number; at?: number } = {}): Change {
  const at = o.at ?? (clock += 1000);
  const id = uuidv7(at);
  const lane = `${graph ?? id}:${by.publicKey}:${o.lane ?? ""}`;
  const seq = o.seq ?? (seqs.get(lane) ?? 0) + 1;
  if (o.seq === undefined) seqs.set(lane, seq);
  return signChange({ id, graph: graph ?? id, kind, author: by.publicKey, seq, ...(o.lane ? { lane: o.lane } : {}), at: new Date(at).toISOString(), body }, by);
}
/** As a vine from before these keys signed it: Ed25519 only. */
const old = (c: Change): Change => {
  const { pqsig: _, ...rest } = c;
  return rest;
};
const refusal = (m: Members, c: Change) => m.refused.find((r) => r.id === c.id)?.reason;

describe("an identity's post-quantum key", () => {
  it("signs what its public half verifies, and nothing else", () => {
    const a = person("Ana");
    expect(isPqKey(a.pqPublicKey)).toBe(true);
    const sig = a.signPq("hello");
    expect(sig).toHaveLength(PQ_SIG_LEN);
    expect(verifyPqSignature(a.pqPublicKey, "hello", sig)).toBe(true);
    expect(verifyPqSignature(a.pqPublicKey, "hullo", sig)).toBe(false);
    expect(verifyPqSignature(person("Ben").pqPublicKey, "hello", sig)).toBe(false);
    expect(verifyPqSignature(a.pqPublicKey, "hello", undefined)).toBe(false);
  });

  it("is added to an identity from before these keys, which keeps its Ed25519 key and gets the same one each time", () => {
    const dir = tempDir();
    const first = loadIdentity(dir, "Ana");
    const file = join(dir, "identity.json");
    const { pqSeed: _, ...before } = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify(before));
    const upgraded = loadIdentity(dir, "Ana");
    expect(upgraded.publicKey).toBe(first.publicKey);
    expect(upgraded.pqPublicKey).not.toBe(first.pqPublicKey);
    expect(loadIdentity(dir, "Ana").pqPublicKey).toBe(upgraded.pqPublicKey);
  });
});

describe("a change's two signatures", () => {
  it("are both made when it is signed; a damaged one is not a change", () => {
    const a = person("Ana");
    const c = change(undefined, "create", a, { name: "g", creator_name: "Ana", pq: a.pqPublicKey });
    expect(c.pqsig).toHaveLength(PQ_SIG_LEN);
    expect(wellFormed(c)).toBe(true);
    expect(wellFormed(old(c))).toBe(true);
    expect(wellFormed({ ...c, pqsig: "short" })).toBe(false);
  });
});

describe("a graph made with post-quantum keys", () => {
  it("holds its creator and everyone added to their keys from the start", () => {
    const [ana, ben] = [person("Ana"), person("Ben")];
    const create = change(undefined, "create", ana, { name: "g", creator_name: "Ana", pq: ana.pqPublicKey });
    const g = create.id;
    const add = change(g, "add_member", ana, { key: ben.publicKey, name: "Ben", role: "admin", pq: ben.pqPublicKey });
    const claim = change(g, "claim", ben, { text: "x" });
    const m = new Members([create, add]);
    expect(m.hasPq(ana.publicKey) && m.hasPq(ben.publicKey)).toBe(true);
    expect(m.pqOk(claim)).toBe(true);
    // Ed25519 alone no longer speaks for either, whatever date the change gives.
    expect(m.pqOk(old(claim))).toBe(false);
    const forged = old(change(g, "remove_member", ben, { key: ana.publicKey }, { at: Date.parse(add.at) + 1, lane: "forgedlane" }));
    expect(wellFormed(forged)).toBe(true);
    const describeIt = old(change(g, "describe", ana, { description: "forged" }));
    const after = new Members([create, add, forged, describeIt]);
    expect(refusal(after, forged)).toMatch(/post-quantum/);
    expect(refusal(after, describeIt)).toMatch(/post-quantum/);
    expect(after.description).toBeNull();
  });

  it("refuses a registration for a member whose key was set when they were added", () => {
    const ana = person("Ana");
    const ben = kept("Ben");
    const fake = forger(ben);
    const create = change(undefined, "create", ana, { name: "g", creator_name: "Ana", pq: ana.pqPublicKey });
    const g = create.id;
    const add = change(g, "add_member", ana, { key: ben.publicKey, name: "Ben", role: "contributor", pq: ben.pqPublicKey });
    const takeover = change(g, "pq_key", fake, { pq: fake.pqPublicKey, cutoff: { "": 99 } }, { at: Date.parse(add.at) + 1 });
    const m = new Members([create, add, takeover]);
    expect(refusal(m, takeover)).toMatch(/set when they were added/);
    expect(m.pqKeys(ben.publicKey).map((k) => k.key)).toEqual([ben.pqPublicKey]);
    expect(m.pqOk(change(g, "claim", fake, { text: "as Ben" }))).toBe(false);
    expect(m.pqOk(change(g, "claim", ben, { text: "Ben" }))).toBe(true);
  });
});

describe("a graph from before post-quantum keys", () => {
  function legacy() {
    const [ana, ben] = [kept("Ana"), kept("Ben")];
    const create = old(change(undefined, "create", ana, { name: "g", creator_name: "Ana" }));
    const g = create.id;
    const add = old(change(g, "add_member", ana, { key: ben.publicKey, name: "Ben", role: "contributor" }));
    const early = old(change(g, "claim", ben, { text: "before" })); // Ben's seq 1
    return { ana, ben, g, create, add, early };
  }

  it("counts Ed25519 alone until a member registers a key", () => {
    const { ana, ben, create, add, early } = legacy();
    const m = new Members([create, add]);
    expect(m.hasPq(ana.publicKey) || m.hasPq(ben.publicKey)).toBe(false);
    expect(m.pqOk(early)).toBe(true);
  });

  it("holds a member to their key from the change after they register it, by number and not by date", () => {
    const { ben, g, create, add, early } = legacy();
    const reg = change(g, "pq_key", ben, { pq: ben.pqPublicKey, cutoff: { "": 1 } }); // seq 2
    const m = new Members([create, add, reg]);
    expect(refusal(m, reg)).toBeUndefined();
    expect(m.hasPq(ben.publicKey)).toBe(true);
    expect(m.pqOk(early)).toBe(true); // made before the key
    const next = change(g, "claim", ben, { text: "after" });
    expect(m.pqOk(next)).toBe(true);
    expect(m.pqOk(old(next))).toBe(false);
    // Dated before the registration, in a lane of its own: still above the cutoff.
    expect(m.pqOk(old(change(g, "claim", ben, { text: "backdated" }, { at: Date.parse(add.at) + 1, lane: "forgedlane" })))).toBe(false);
    expect(m.pqOk(old(change(g, "claim", ben, { text: "backdated" }, { at: Date.parse(add.at) + 1, seq: 7 })))).toBe(false);
  });

  it("doesn't let a registration be made without the key's own signature", () => {
    const { ben, g, create, add } = legacy();
    const other = person("Other");
    const reg = change(g, "pq_key", ben, { pq: other.pqPublicKey, cutoff: { "": 1 } });
    const m = new Members([create, add, reg]);
    expect(refusal(m, reg)).toBe("bad pq_key");
    expect(m.hasPq(ben.publicKey)).toBe(false);
  });

  it("gives a forger who registers a second key for a member no way to sign as them", () => {
    const { ben, g, create, add } = legacy();
    const fake = forger(ben);
    expect(fake.publicKey).toBe(ben.publicKey);
    const reg = change(g, "pq_key", ben, { pq: ben.pqPublicKey, cutoff: { "": 1 } });
    // Dated before the real one, so it is folded first.
    const forgedReg = change(g, "pq_key", fake, { pq: fake.pqPublicKey, cutoff: {} }, { at: Date.parse(add.at) + 1, lane: "forgedlane" });
    const m = new Members([create, add, reg, forgedReg]);
    expect(m.pqKeys(ben.publicKey)).toHaveLength(2);
    // The forger's changes lack Ben's signature. Ben's lack the forger's: his stop counting until an admin adds him again.
    expect(m.pqOk(change(g, "claim", fake, { text: "as Ben" }, { lane: "forgedlane" }))).toBe(false);
    expect(m.pqOk(change(g, "claim", ben, { text: "Ben" }))).toBe(false);
  });

  it("holds someone added again to the key they joined with, apart from what they wrote before", () => {
    const { ana, ben, g, create, add, early } = legacy();
    const remove = old(change(g, "remove_member", ana, { key: ben.publicKey, cutoff: { "": 1 } }));
    const again = old(change(g, "add_member", ana, { key: ben.publicKey, name: "Ben", role: "contributor", pq: ben.pqPublicKey, pq_cutoff: { "": 1 } }));
    const m = new Members([create, add, remove, again]);
    expect(m.pqKeys(ben.publicKey)).toEqual([{ key: ben.pqPublicKey, cutoff: { "": 1 } }]);
    expect(m.pqOk(early)).toBe(true);
    expect(m.pqOk(old(change(g, "claim", ben, { text: "after" })))).toBe(false);
  });
});
