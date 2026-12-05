// the parts of node:crypto that vine uses, for a browser bundle.
//
// vine's crypto calls are all synchronous (signing a change, checking one,
// sealing a signalling message), and WebCrypto is async, so these are the
// @noble libraries: pure JS, synchronous, and the same bytes on the wire.
// The bundler points "node:crypto" here; src/ is not changed.
import { gcm } from "@noble/ciphers/aes.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256, sha384 } from "@noble/hashes/sha2.js";
import { Buffer } from "buffer";

type Bytes = Uint8Array;
const bytes = (v: string | Bytes): Bytes => (typeof v === "string" ? new TextEncoder().encode(v) : v);
const out = (b: Bytes, enc?: string): any => (enc ? Buffer.from(b).toString(enc as BufferEncoding) : Buffer.from(b));

export function randomBytes(n: number): Buffer {
  return Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(n)));
}
export const randomUUID = () => globalThis.crypto.randomUUID();

function only(name: string, want: string) {
  if (name !== want) throw new Error(`node:crypto shim: only ${want}, not ${name}`);
}

export function createHash(name: string) {
  only(name, "sha256");
  const h = sha256.create();
  const self = { update: (v: string | Bytes) => (h.update(bytes(v)), self), digest: (enc?: string) => out(h.digest(), enc) };
  return self;
}

export function createHmac(name: string, key: string | Bytes) {
  if (name !== "sha384") only(name, "sha256");
  const h = hmac.create(name === "sha384" ? sha384 : sha256, bytes(key));
  const self = { update: (v: string | Bytes) => (h.update(bytes(v)), self), digest: (enc?: string) => out(h.digest(), enc) };
  return self;
}

export function hkdfSync(name: string, ikm: string | Bytes, salt: string | Bytes, info: string | Bytes, length: number): ArrayBuffer {
  only(name, "sha256");
  const k = hkdf(sha256, bytes(ikm), bytes(salt), bytes(info), length);
  return k.buffer.slice(k.byteOffset, k.byteOffset + k.byteLength) as ArrayBuffer;
}

// AES-256-GCM with node's shape: the tag is asked for (or given) apart from the body.
export function createCipheriv(name: string, key: Bytes, iv: Bytes) {
  only(name, "aes-256-gcm");
  const parts: Bytes[] = [];
  let tag: Bytes | undefined;
  return {
    update: (v: string | Bytes) => (parts.push(bytes(v)), Buffer.alloc(0)),
    final() {
      const sealed = gcm(key, iv).encrypt(Buffer.concat(parts));
      tag = sealed.subarray(sealed.length - 16);
      return Buffer.from(sealed.subarray(0, sealed.length - 16));
    },
    getAuthTag: () => Buffer.from(tag!),
  };
}

export function createDecipheriv(name: string, key: Bytes, iv: Bytes) {
  only(name, "aes-256-gcm");
  const parts: Bytes[] = [];
  let tag: Bytes | undefined;
  return {
    setAuthTag: (t: Bytes) => void (tag = t),
    update: (v: Bytes) => (parts.push(v), Buffer.alloc(0)),
    // Throws if the tag doesn't match, as node's does.
    final: () => Buffer.from(gcm(key, iv).decrypt(Buffer.concat([...parts, tag!]))),
  };
}

export function timingSafeEqual(a: Bytes, b: Bytes): boolean {
  if (a.length !== b.length) throw new RangeError("Input buffers must have the same byte length");
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}

// Ed25519 keys in the DER wrappers node reads and writes: SPKI for public, PKCS#8 for private.
const SPKI = Buffer.from("302a300506032b6570032100", "hex");
const PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex");
interface Key {
  kind: "public" | "private";
  raw: Bytes;
  export(o: { format: "der"; type: "spki" | "pkcs8" }): Buffer;
}
const key = (kind: Key["kind"], raw: Bytes): Key => ({ kind, raw, export: () => Buffer.concat([kind === "public" ? SPKI : PKCS8, raw]) });

export function createPublicKey(o: { key: Bytes; format: "der"; type: "spki" }): Key {
  return key("public", o.key.subarray(SPKI.length));
}
export function createPrivateKey(o: { key: Bytes; format: "der"; type: "pkcs8" }): Key {
  return key("private", o.key.subarray(PKCS8.length));
}
export function generateKeyPairSync(name: string): { publicKey: Key; privateKey: Key } {
  only(name, "ed25519");
  const seed = ed25519.utils.randomSecretKey();
  return { publicKey: key("public", ed25519.getPublicKey(seed)), privateKey: key("private", seed) };
}
export function sign(_: null, message: Bytes, k: Key): Buffer {
  return Buffer.from(ed25519.sign(message, k.raw));
}
export function verify(_: null, message: Bytes, k: Key, signature: Bytes): boolean {
  return ed25519.verify(signature, message, k.raw);
}
