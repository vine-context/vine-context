// Post-quantum protection for links, on top of WebRTC's own encryption.
//
// WebRTC encrypts a data channel with DTLS, and the DTLS stacks vine links
// over today agree its keys with elliptic curves only. Someone who records a
// link's traffic now could decrypt it once a large enough quantum computer
// exists. So every link also agrees keys of its own, inside the channel, and
// seals each frame with them:
//
//   - a hybrid key exchange: X25519 and ML-KEM-1024 (FIPS 203), so the keys
//     hold unless both are broken;
//   - mixed with a secret the two sides already share (the group secret on a
//     mesh link, the join code's secret on a join), which no recording holds;
//   - HKDF-SHA-384 over all of it and the handshake's transcript, one
//     AES-256-GCM key per direction, and a counter for each frame's nonce, so a
//     frame can't be replayed, dropped or reordered unnoticed.
//
// These are the CNSA 2.0 choices (ML-KEM-1024, AES-256, SHA-384). The public
// halves travel in the handshake's first frames and are covered by its
// Ed25519 signatures and HMAC proofs, so someone in the middle can't swap them.

import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha384 } from "@noble/hashes/sha2.js";
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { b64u, unb64u } from "./link.js";

/** The key exchange's name, as handshakes carry it. */
export const KEX = "x25519+mlkem1024";

const X_LEN = 32;
const EK_LEN = 1568;
const CT_LEN = 1568;

/** One side's public halves: an X25519 key and an ML-KEM encapsulation key. */
export interface KexOffer {
  alg: string;
  x: string;
  k: string;
}

/** The other side's answer to an offer: its own X25519 key and an ML-KEM ciphertext. */
export interface KexReply {
  x: string;
  c: string;
}

/** A link's key exchange: made once per link, its secret halves never leave this machine. */
export class Kex {
  readonly offer: KexOffer;
  private readonly xSecret: Uint8Array;
  private readonly dk: Uint8Array;

  constructor() {
    this.xSecret = new Uint8Array(randomBytes(32));
    const { publicKey, secretKey } = ml_kem1024.keygen(new Uint8Array(randomBytes(64)));
    this.dk = secretKey;
    this.offer = { alg: KEX, x: b64u(Buffer.from(x25519.getPublicKey(this.xSecret))), k: b64u(Buffer.from(publicKey)) };
  }

  /** The X25519 shared secret with their public key. */
  dh(theirX: string): Buffer {
    return dh(this.xSecret, theirX);
  }

  /** Opens a ciphertext made for this side's encapsulation key. */
  decapsulate(c: string): Buffer {
    const ct = unb64u(c);
    if (ct.length !== CT_LEN) throw new Error("bad ML-KEM ciphertext");
    return Buffer.from(ml_kem1024.decapsulate(new Uint8Array(ct), this.dk));
  }
}

function dh(secret: Uint8Array, theirX: string): Buffer {
  const pub = unb64u(theirX);
  if (pub.length !== X_LEN) throw new Error("bad X25519 key");
  const s = Buffer.from(x25519.getSharedSecret(secret, new Uint8Array(pub)));
  // A low-order point gives all zeroes: refuse it rather than key with it.
  if (s.every((b) => b === 0)) throw new Error("bad X25519 key");
  return s;
}

/** Is this a well-formed offer of the exchange this vine speaks? */
export function isOffer(o: unknown): o is KexOffer {
  const v = o as KexOffer;
  return !!v && v.alg === KEX && typeof v.x === "string" && typeof v.k === "string" && unb64u(v.x).length === X_LEN && unb64u(v.k).length === EK_LEN;
}

export function isReply(o: unknown): o is KexReply {
  const v = o as KexReply;
  return !!v && typeof v.x === "string" && typeof v.c === "string" && unb64u(v.x).length === X_LEN && unb64u(v.c).length === CT_LEN;
}

/** Encapsulates a fresh secret to their offer's ML-KEM key: the ciphertext to send them, and the secret. */
export function encapsulate(their: KexOffer): { c: string; ss: Buffer } {
  const { cipherText, sharedSecret } = ml_kem1024.encapsulate(new Uint8Array(unb64u(their.k)), new Uint8Array(randomBytes(32)));
  return { c: b64u(Buffer.from(cipherText)), ss: Buffer.from(sharedSecret) };
}

/**
 * Answers an offer without an offer of one's own (the newcomer's side of a
 * join): a fresh X25519 key and an ML-KEM ciphertext, and the two secrets.
 */
export function reply(their: KexOffer): { reply: KexReply; dh: Buffer; ss: Buffer } {
  const xSecret = new Uint8Array(randomBytes(32));
  const { c, ss } = encapsulate(their);
  return { reply: { x: b64u(Buffer.from(x25519.getPublicKey(xSecret))), c }, dh: dh(xSecret, their.x), ss };
}

/** A short hash of the given parts, for binding key-exchange messages into what a handshake signs. */
export function bind(...parts: unknown[]): string {
  return b64u(Buffer.from(sha384(new TextEncoder().encode(JSON.stringify(["vine-kex-v1", ...parts]))))).slice(0, 43);
}

/**
 * Both directions' keys for a link. `secrets` are the key exchange's outputs,
 * in an order both sides agree on; `psk` is the secret both already share;
 * `transcript` names the handshake. Each side's sending key is labelled with
 * its own name (`me`), its receiving key with the other's (`them`).
 */
export function sessionKeys(o: { secrets: Buffer[]; psk: Buffer; transcript: string; me: string; them: string }): Sealer {
  const ikm = new Uint8Array(Buffer.concat(o.secrets));
  const key = (who: string) => Buffer.from(hkdf(sha384, ikm, new Uint8Array(o.psk), new TextEncoder().encode(`vine-link-v1:${o.transcript}:${who}`), 32));
  return new Sealer(key(o.me), key(o.them));
}

/** A frame sealed with a link's keys. */
export type SealedFrame = {
  t: "sealed";
  n: number;
  d: string;
};

const nonce = (n: number) => {
  const b = Buffer.alloc(12);
  b.writeBigUInt64BE(BigInt(n), 4);
  return b;
};

/** Seals frames for one link, and opens theirs. Frames must arrive in the order they were sent. */
export class Sealer {
  private sent = 0;
  private received = 0;

  constructor(
    private readonly sendKey: Buffer,
    private readonly recvKey: Buffer,
  ) {}

  seal(frame: unknown): SealedFrame {
    const n = this.sent++;
    const c = createCipheriv("aes-256-gcm", this.sendKey, nonce(n));
    const body = Buffer.concat([c.update(JSON.stringify(frame)), c.final()]);
    return { t: "sealed", n, d: b64u(Buffer.concat([body, c.getAuthTag()])) };
  }

  /** The frame inside, or an error: wrong key, changed, replayed or out of order. */
  open(f: SealedFrame): any {
    if (f.n !== this.received || typeof f.d !== "string") throw new Error("frame out of order");
    const raw = unb64u(f.d);
    if (raw.length < 16) throw new Error("frame too short");
    const d = createDecipheriv("aes-256-gcm", this.recvKey, nonce(f.n));
    d.setAuthTag(raw.subarray(raw.length - 16));
    const out = JSON.parse(Buffer.concat([d.update(raw.subarray(0, raw.length - 16)), d.final()]).toString());
    this.received++;
    return out;
  }
}
