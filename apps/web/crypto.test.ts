// Does the browser's crypto (platform/crypto.ts, @noble) make and read
// the same bytes as node:crypto, for every call vine makes?
//   npx vitest run --config apps/web/vitest.config.ts
import * as node from "node:crypto";
import { describe, expect, it } from "vitest";
import * as web from "./platform/crypto.js";

const both = [
  ["node signs, browser reads", node, web],
  ["browser signs, node reads", web, node],
] as const;

describe.each(both)("%s", (_, a: any, b: any) => {
  it("an Ed25519 key in vine's stored form signs what the other side verifies", () => {
    const { publicKey, privateKey } = a.generateKeyPairSync("ed25519");
    // As src/core/identity.ts stores them: the raw public key, and the private key as PKCS#8 DER.
    const stored = { pub: publicKey.export({ format: "der", type: "spki" }).subarray(12), priv: privateKey.export({ format: "der", type: "pkcs8" }) };
    expect(stored.pub).toHaveLength(32);
    const message = Buffer.from('vine-change-v1:{"at":"2026-12-01T00:00:00.000Z","kind":"claim"}');
    const sig = a.sign(null, message, a.createPrivateKey({ key: stored.priv, format: "der", type: "pkcs8" }));
    const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), stored.pub]);
    expect(b.verify(null, message, b.createPublicKey({ key: spki, format: "der", type: "spki" }), sig)).toBe(true);
    expect(b.verify(null, Buffer.from("something else"), b.createPublicKey({ key: spki, format: "der", type: "spki" }), sig)).toBe(false);
    // The other side loads the same stored private key and makes the same signature (Ed25519 is deterministic).
    expect(Buffer.from(b.sign(null, message, b.createPrivateKey({ key: stored.priv, format: "der", type: "pkcs8" }))).equals(Buffer.from(sig))).toBe(true);
  });

  it("a signalling message sealed as src/p2p/link.ts does opens on the other side", () => {
    const key = Buffer.from(a.hkdfSync("sha256", Buffer.alloc(32, 7), "room-id", "vine-signal-v1", 32));
    const iv = a.randomBytes(12);
    const c = a.createCipheriv("aes-256-gcm", key, iv);
    const body = Buffer.concat([c.update(JSON.stringify({ t: "offer", sdp: "v=0…" })), c.final()]);
    const raw = Buffer.concat([iv, c.getAuthTag(), body]);

    const key2 = Buffer.from(b.hkdfSync("sha256", Buffer.alloc(32, 7), "room-id", "vine-signal-v1", 32));
    expect(key2.equals(key)).toBe(true);
    const d = b.createDecipheriv("aes-256-gcm", key2, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    expect(JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString())).toEqual({ t: "offer", sdp: "v=0…" });
    // A changed byte is refused.
    raw[30]! ^= 1;
    const bad = b.createDecipheriv("aes-256-gcm", key2, raw.subarray(0, 12));
    bad.setAuthTag(raw.subarray(12, 28));
    expect(() => Buffer.concat([bad.update(raw.subarray(28)), bad.final()])).toThrow();
  });

  it("hashes and proofs match", () => {
    expect(a.createHash("sha256").update("vine-room:").update(Buffer.from([1, 2, 3])).digest("hex")).toBe(b.createHash("sha256").update("vine-room:").update(Buffer.from([1, 2, 3])).digest("hex"));
    expect(Buffer.from(a.createHash("sha256").update("x").digest()).equals(Buffer.from(b.createHash("sha256").update("x").digest()))).toBe(true);
    const proof = (m: any) => m.createHmac("sha256", Buffer.alloc(32, 9)).update("vine-join-v1:nonce:peer").digest();
    expect(Buffer.from(proof(a)).equals(Buffer.from(proof(b)))).toBe(true);
    expect(b.timingSafeEqual(proof(a), proof(b))).toBe(true);
    // As src/p2p/link.ts proves a join code's secret.
    const proof384 = (m: any) => m.createHmac("sha384", Buffer.alloc(32, 9)).update("vine-join-v2:nonce:peer").digest();
    expect(Buffer.from(proof384(a)).equals(Buffer.from(proof384(b)))).toBe(true);
    expect(proof384(b)).toHaveLength(48);
  });
});
