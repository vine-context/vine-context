// This install's identity: a display name and two key pairs. The Ed25519 key
// is who the install is: its public half is the member's id in every graph.
// The ML-DSA-87 key (FIPS 204) is a post-quantum signature key that signs
// beside it, so a signature holds unless both are broken: a quantum computer
// that can forge Ed25519 still can't sign as this install. Peers send their
// public keys and sign the host's challenge with both, so a host that approved
// a key recognises it again in later sessions.

import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { platform, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { b64u, unb64u } from "../p2p/link.js";

export interface Identity {
  name: string;
  /** Raw 32-byte Ed25519 public key, base64url. */
  publicKey: string;
  /** Raw ML-DSA-87 public key, base64url. */
  pqPublicKey: string;
  sign(message: string): string;
  /** The ML-DSA-87 signature of a message, base64url. */
  signPq(message: string): string;
}

/** The post-quantum signature scheme's name, as status shows it. */
export const PQ_SIGNATURE = "ML-DSA-87";
const PQ_KEY_BYTES = 2592;
const PQ_SIG_BYTES = 4627;
/** How long an ML-DSA-87 public key and signature are in base64url. */
export const PQ_KEY_LEN = Math.ceil((PQ_KEY_BYTES * 4) / 3);
export const PQ_SIG_LEN = Math.ceil((PQ_SIG_BYTES * 4) / 3);

/** Is this the shape of an ML-DSA-87 public key? */
export const isPqKey = (k: unknown): k is string => typeof k === "string" && k.length === PQ_KEY_LEN && /^[A-Za-z0-9_-]+$/.test(k);

/** What a display name may be: 1–40 letters, digits, spaces, dots, dashes or underscores. */
export const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u;

const identityFile = (dataDir: string) => join(dataDir, "identity.json");

function storedName(dataDir: string): string | undefined {
  try {
    const n = JSON.parse(readFileSync(identityFile(dataDir), "utf8")).name;
    return typeof n === "string" && NAME_RE.test(n) ? n : undefined;
  } catch {
    return undefined;
  }
}

/** Where a display name came from, strongest first. */
export type NameSource = "VINE_USER" | "chosen" | "git" | "os" | "login" | "generated";

/**
 * Sources that are a guess rather than the person's own name: ask them for a
 * name instead of only offering to change it.
 */
export const isGuessedName = (source: NameSource): boolean => source === "login" || source === "generated";

/** The raw places a name can be found on this machine. Tests pass their own. */
export interface NameProbes {
  /** git's global user.name. */
  git(): string | undefined;
  /** The full name on the computer account. */
  os(): string | undefined;
  /** The login name. */
  login(): string | undefined;
}

const run = (cmd: string, args: string[]): string | undefined => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim() || undefined;
  } catch {
    return undefined;
  }
};

const login = (): string | undefined => {
  try {
    return userInfo().username || undefined;
  } catch {
    return undefined; // no passwd entry, as in some containers
  }
};

const systemProbes: NameProbes = {
  git: () => run("git", ["config", "--global", "user.name"]),
  os: () => {
    if (platform() === "darwin") return run("id", ["-F"]);
    if (platform() === "win32") return undefined;
    const user = login();
    // The passwd entry's fifth field, up to its first comma, is the full name.
    return user ? run("getent", ["passwd", user])?.split(":")[4]?.split(",")[0] : undefined;
  },
  login,
};

/** Account names that say nothing about who someone is, and collide between machines. */
const GENERIC = new Set([
  "root", "admin", "administrator", "system administrator", "user", "guest", "owner", "default", "home", "dev", "developer", "test",
  "ubuntu", "debian", "fedora", "centos", "ec2-user", "ec2 default user", "cloud user", "azureuser", "runner", "codespace", "gitpod",
  "vscode", "node", "pi", "docker", "vagrant",
]);

/** A found name, cleaned to a valid display name; nothing if it is unusable or generic. */
function usable(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const n = raw.replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/^[^\p{L}\p{N}]+/u, "").slice(0, 40).trim();
  return NAME_RE.test(n) && !GENERIC.has(n.toLowerCase()) ? n : undefined;
}

const ADJECTIVES = [
  "Amber", "Brisk", "Calm", "Clever", "Copper", "Dusty", "Early", "Fern", "Gentle", "Golden", "Hazel", "Ivory", "Jolly", "Keen", "Lively", "Mellow",
  "Misty", "Nimble", "Olive", "Plucky", "Quiet", "Rustic", "Sandy", "Silver", "Spry", "Steady", "Sunny", "Tidy", "Velvet", "Warm", "Wild", "Zesty",
];
const ANIMALS = [
  "Badger", "Bison", "Crane", "Dingo", "Egret", "Falcon", "Gecko", "Heron", "Ibis", "Jackal", "Kestrel", "Lemur", "Lynx", "Marten", "Newt", "Ocelot",
  "Osprey", "Otter", "Panda", "Puffin", "Quail", "Raven", "Robin", "Stoat", "Swift", "Tapir", "Thrush", "Vole", "Walrus", "Wombat", "Wren", "Yak",
];

/** A made-up name that is always the same for a key, for when nothing better is found. */
export function generatedName(publicKey: string): string {
  const h = createHash("sha256").update("vine-name-v1:").update(unb64u(publicKey)).digest();
  return `${ADJECTIVES[h[0]! % ADJECTIVES.length]} ${ANIMALS[h[1]! % ANIMALS.length]}`;
}

/**
 * Your display name in graphs and where it came from: VINE_USER, else the name
 * you set (update_context, or `vine setup`), else git's user.name, else the full name on your
 * computer account, else your login name, else a name made up from your key.
 */
export function resolveName(dataDir: string, probes: NameProbes = systemProbes): { name: string; source: NameSource } {
  if (process.env.VINE_USER) return { name: process.env.VINE_USER, source: "VINE_USER" };
  const stored = storedName(dataDir);
  if (stored) return { name: stored, source: "chosen" };
  for (const source of ["git", "os", "login"] as const) {
    const name = usable(probes[source]());
    if (name) return { name, source };
  }
  return { name: generatedName(storedKeys(dataDir).publicKey), source: "generated" };
}

export function defaultName(dataDir: string): string {
  return resolveName(dataDir).name;
}

/** Where the name comes from, for telling people how to change it. */
export function nameSource(dataDir: string): NameSource {
  return resolveName(dataDir).source;
}

/** Saves your display name with your key. */
export function setName(dataDir: string, name: string): string {
  const n = name.trim();
  if (!NAME_RE.test(n)) throw new Error("Names are 1–40 letters, digits, spaces, dots, dashes or underscores, starting with a letter or digit.");
  loadIdentity(dataDir, n); // creates the key if this is the first use
  const file = identityFile(dataDir);
  const stored = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...stored, name: n }, null, 1) + "\n", { mode: 0o600 });
  return n;
}

/** A short, readable form of a public key, for people comparing keys. */
export function fingerprint(publicKey: string): string {
  return createHash("sha256").update(unb64u(publicKey)).digest("hex").slice(0, 12).replace(/(.{4})(?!$)/g, "$1-");
}

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function verifySignature(publicKey: string, message: string, signature: unknown): boolean {
  if (typeof signature !== "string") return false;
  try {
    const raw = unb64u(publicKey);
    if (raw.length !== 32) return false;
    const key = createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: "der", type: "spki" });
    return verify(null, Buffer.from(message), key, unb64u(signature));
  } catch {
    return false;
  }
}

// Checking an ML-DSA signature takes a few milliseconds, and the same change is
// checked again whenever membership is worked out anew: remember the answers.
const pqChecked = new Map<string, boolean>();

/** Does this ML-DSA-87 signature of the message verify with the key? */
export function verifyPqSignature(pqPublicKey: unknown, message: string, signature: unknown): boolean {
  if (!isPqKey(pqPublicKey) || typeof signature !== "string" || signature.length !== PQ_SIG_LEN) return false;
  const id = createHash("sha256").update(pqPublicKey).update("\0").update(signature).update("\0").update(message).digest("base64");
  const known = pqChecked.get(id);
  if (known !== undefined) return known;
  let ok = false;
  try {
    ok = ml_dsa87.verify(new Uint8Array(unb64u(signature)), new TextEncoder().encode(message), new Uint8Array(unb64u(pqPublicKey)));
  } catch {
    ok = false;
  }
  if (pqChecked.size >= 100_000) pqChecked.clear();
  pqChecked.set(id, ok);
  return ok;
}

interface Stored {
  publicKey: string;
  privateKey: string;
  /** The 32-byte seed the ML-DSA-87 key pair is made from, base64. */
  pqSeed: string;
}

function save(file: string, stored: object) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(stored, null, 1) + "\n", { mode: 0o600 });
  chmodSync(file, 0o600);
}

/** This install's keys from <dataDir>/identity.json, created on first use. An identity from before ML-DSA keys is given one. */
function storedKeys(dataDir: string): Stored {
  const file = identityFile(dataDir);
  if (existsSync(file)) {
    const stored = JSON.parse(readFileSync(file, "utf8"));
    if (typeof stored.pqSeed === "string") return stored;
    const withSeed = { ...stored, pqSeed: randomBytes(32).toString("base64") };
    save(file, withSeed);
    return withSeed;
  }
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(SPKI_PREFIX.length);
  const stored = { publicKey: b64u(raw), privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"), pqSeed: randomBytes(32).toString("base64") };
  save(file, stored);
  return stored;
}

// Making the ML-DSA key pair from its seed takes a few milliseconds: once per seed.
const pqKeys = new Map<string, { publicKey: string; secretKey: Uint8Array }>();

function pqKeyPair(seed: string): { publicKey: string; secretKey: Uint8Array } {
  let k = pqKeys.get(seed);
  if (!k) {
    const raw = Buffer.from(seed, "base64");
    if (raw.length !== 32) throw new Error("identity.json: the post-quantum key seed is damaged.");
    const made = ml_dsa87.keygen(new Uint8Array(raw));
    k = { publicKey: b64u(Buffer.from(made.publicKey)), secretKey: made.secretKey };
    pqKeys.set(seed, k);
  }
  return k;
}

/** Loads this install's identity from <dataDir>/identity.json, creating it on first use. */
export function loadIdentity(dataDir: string, name = defaultName(dataDir)): Identity {
  const stored = storedKeys(dataDir);
  const key = createPrivateKey({ key: Buffer.from(stored.privateKey, "base64"), format: "der", type: "pkcs8" });
  const pq = pqKeyPair(stored.pqSeed);
  return {
    name,
    publicKey: stored.publicKey,
    pqPublicKey: pq.publicKey,
    sign: (message) => b64u(sign(null, Buffer.from(message), key)),
    signPq: (message) => b64u(Buffer.from(ml_dsa87.sign(new TextEncoder().encode(message), pq.secretKey))),
  };
}
