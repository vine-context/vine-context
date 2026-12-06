// Which remote embedder this machine uses, and with what settings.
//
// In order, each setting comes from:
//   1. Vine's environment variables (VINE_EMBEDDER, VINE_EMBEDDER_MODEL, ...)
//   2. the saved profile VINE_EMBEDDER names, or else the one `vine embedder use` made active
//   3. the provider's own variables (OPENAI_API_KEY, OLLAMA_HOST, ...) and defaults
//
// A provider's own key never chooses the provider: many people have
// OPENAI_API_KEY set for other tools, and only VINE_EMBEDDER or an active
// profile sends claim text anywhere.
//
// Profiles are kept in <dataDir>/embedders.json, which never holds a secret.
// A profile's key is in the OS keychain, an environment variable, or a file
// only the owner can read (src/core/secret.ts).

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EmbedderChoice } from "./embed.js";
import { RemoteEmbedder, type RemoteSettings } from "./embed-remote.js";
import { defaultDataDir } from "./paths.js";
import { keychainDelete, keychainGet, keychainSet, type SecretStore } from "./secret.js";

/** The providers a profile or VINE_EMBEDDER can name. Both speak the OpenAI embeddings API. */
export const PROVIDERS = ["openai", "ollama"] as const;
export type Provider = (typeof PROVIDERS)[number];

export interface Profile {
  provider: Provider;
  model?: string;
  baseUrl?: string;
  dimensions?: number;
  headers?: Record<string, string>;
  authHeader?: string;
  authScheme?: string;
  queryPrefix?: string;
  documentPrefix?: string;
  batch?: number;
  /** Where the key is. No key: none is sent (a local server). */
  key?: { store: SecretStore; env?: string };
}

interface ProfilesFile {
  active?: string;
  profiles: Record<string, Profile>;
}

const KEYCHAIN_SERVICE = "vine-context-embedder";
export const KEY_ENV = "VINE_EMBEDDER_API_KEY";
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

const DEFAULT_MODEL: Record<Provider, string> = { openai: "text-embedding-3-small", ollama: "nomic-embed-text" };

/** Prefixes some open models were trained with; Ollama profiles get them unless they set their own. */
const KNOWN_PREFIXES: Record<string, { query: string; document: string }> = {
  "nomic-embed-text": { query: "search_query: ", document: "search_document: " },
  "mxbai-embed-large": { query: "Represent this sentence for searching relevant passages: ", document: "" },
  "snowflake-arctic-embed": { query: "Represent this sentence for searching relevant passages: ", document: "" },
};

const profilesFile = (dataDir: string) => join(dataDir, "embedders.json");
const secretsFile = (dataDir: string) => join(dataDir, "embedder-secrets.json");

function readJson<T>(file: string, fallback: T): T {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch (e) {
    throw new Error(`Can't read ${file}: ${(e as Error).message}`);
  }
}

function writePrivate(file: string, value: unknown): void {
  mkdirSync(join(file, ".."), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 1) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

export function readProfiles(dataDir = defaultDataDir()): ProfilesFile {
  const f = readJson<ProfilesFile>(profilesFile(dataDir), { profiles: {} });
  return { active: f.active, profiles: f.profiles ?? {} };
}

/** What `vine embedder use` chose: a profile or a built-in name, if anything. */
export function activeName(dataDir = defaultDataDir()): string | undefined {
  try {
    return readProfiles(dataDir).active;
  } catch {
    return undefined;
  }
}

export function profileNames(dataDir = defaultDataDir()): string[] {
  try {
    return Object.keys(readProfiles(dataDir).profiles).sort();
  } catch {
    return [];
  }
}

/** Saves a profile, and its key where the profile says. Never writes the key into embedders.json. */
export function saveProfile(dataDir: string, name: string, profile: Profile, key?: string): void {
  if (!NAME.test(name)) throw new Error(`Profile names are lower-case letters, digits and dashes (up to 40): '${name}'.`);
  if ((PROVIDERS as readonly string[]).includes(name) || BUILT_IN_NAMES.includes(name))
    throw new Error(`'${name}' is the name of a provider or built-in embedder: give the profile another name.`);
  if (!(PROVIDERS as readonly string[]).includes(profile.provider)) throw new Error(`Unknown provider '${profile.provider}'. Available: ${PROVIDERS.join(", ")}.`);
  const store = profile.key?.store;
  if (store === "keychain") {
    if (!key) throw new Error("No key was given to keep in the keychain.");
    keychainSet(KEYCHAIN_SERVICE, name, key);
  } else if (store === "file") {
    if (!key) throw new Error("No key was given to keep in a file.");
    const all = readJson<Record<string, string>>(secretsFile(dataDir), {});
    all[name] = key;
    writePrivate(secretsFile(dataDir), all);
  }
  const f = readProfiles(dataDir);
  f.profiles[name] = profile;
  writePrivate(profilesFile(dataDir), f);
}

/** Removes a profile and the key it kept here. Returns false when there was none. */
export function removeProfile(dataDir: string, name: string): boolean {
  const f = readProfiles(dataDir);
  const p = f.profiles[name];
  if (!p) return false;
  if (p.key?.store === "keychain") keychainDelete(KEYCHAIN_SERVICE, name);
  if (p.key?.store === "file") {
    const all = readJson<Record<string, string>>(secretsFile(dataDir), {});
    delete all[name];
    if (Object.keys(all).length) writePrivate(secretsFile(dataDir), all);
    else rmSync(secretsFile(dataDir), { force: true });
  }
  delete f.profiles[name];
  if (f.active === name) delete f.active;
  writePrivate(profilesFile(dataDir), f);
  return true;
}

const BUILT_IN_NAMES = ["auto", "hash", "hash-256", "bge-small", "minilm"];

/** The profile or built-in embedder used when VINE_EMBEDDER isn't set; undefined goes back to the default (auto). */
export function useProfile(dataDir: string, name: string | undefined): void {
  const f = readProfiles(dataDir);
  if (name === "auto") name = undefined;
  if (name !== undefined && !BUILT_IN_NAMES.includes(name) && !f.profiles[name]) throw new Error(`There's no embedder profile '${name}'. Saved: ${Object.keys(f.profiles).join(", ") || "none"}.`);
  if (name === undefined) delete f.active;
  else f.active = name;
  writePrivate(profilesFile(dataDir), f);
}

/** The key a profile keeps, from wherever it keeps it. */
function profileKey(dataDir: string, name: string, p: Profile, env: NodeJS.ProcessEnv): { key?: string; from?: string } {
  switch (p.key?.store) {
    case "keychain": {
      const key = keychainGet(KEYCHAIN_SERVICE, name);
      return key ? { key, from: "keychain" } : {};
    }
    case "file": {
      const key = readJson<Record<string, string>>(secretsFile(dataDir), {})[name];
      return key ? { key, from: "file" } : {};
    }
    case "env": {
      const v = p.key.env ?? KEY_ENV;
      return env[v] ? { key: env[v], from: `env ${v}` } : {};
    }
    default:
      return {};
  }
}

const num = (v: string | undefined, what: string): number | undefined => {
  if (v === undefined || v === "") return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${what} must be a whole number, not '${v}'.`);
  return n;
};

function headersFrom(v: string | undefined): Record<string, string> | undefined {
  if (!v) return undefined;
  let h: unknown;
  try {
    h = JSON.parse(v);
  } catch {
    throw new Error("VINE_EMBEDDER_HEADERS must be a JSON object of header names and values.");
  }
  if (!h || typeof h !== "object" || Array.isArray(h) || !Object.values(h).every((x) => typeof x === "string"))
    throw new Error("VINE_EMBEDDER_HEADERS must be a JSON object of header names and values.");
  return h as Record<string, string>;
}

/** Ollama's address from OLLAMA_HOST, which may leave out the scheme or port. */
function ollamaBase(host: string | undefined): string {
  if (!host) return "http://localhost:11434/v1";
  const withScheme = /^https?:\/\//.test(host) ? host : `http://${host}`;
  const u = new URL(withScheme);
  if (!u.port && !/^https?:\/\/[^/]+:\d+/.test(withScheme) && u.protocol === "http:") u.port = "11434";
  return `${u.origin}/v1`;
}

/** A profile's base URL; for Ollama, `/v1` is added when the address has no path. */
function profileBase(p: Profile): string | undefined {
  if (!p.baseUrl) return undefined;
  if (p.provider === "ollama") {
    const u = new URL(/^https?:\/\//.test(p.baseUrl) ? p.baseUrl : `http://${p.baseUrl}`);
    return u.pathname === "/" ? `${u.origin}/v1` : p.baseUrl;
  }
  return p.baseUrl;
}

interface Resolved {
  settings: RemoteSettings;
  provider: Provider;
  /** The profile used, if any. */
  profile?: string;
  /** Where each setting came from. Never a secret's value. */
  sources: Record<string, string>;
}

/**
 * The remote embedder's settings for a name (VINE_EMBEDDER's value), or for the
 * active profile when name is undefined. Undefined when neither applies.
 */
export function resolveSettings(name: string | undefined, opts: { dataDir?: string; env?: NodeJS.ProcessEnv } = {}): Resolved | undefined {
  const dataDir = opts.dataDir ?? defaultDataDir();
  const env = opts.env ?? process.env;
  const file = readProfiles(dataDir);
  let profileName: string | undefined;
  let provider: Provider;
  let profile: Profile | undefined;
  if (name === undefined) {
    if (!file.active || BUILT_IN_NAMES.includes(file.active)) return undefined;
    profileName = file.active;
    profile = file.profiles[profileName];
    if (!profile) throw new Error(`The active embedder profile '${profileName}' is missing from ${profilesFile(dataDir)}: run \`vine embedder use auto\` or add it again.`);
    provider = profile.provider;
  } else if ((PROVIDERS as readonly string[]).includes(name)) {
    provider = name as Provider;
  } else if (file.profiles[name]) {
    profileName = name;
    profile = file.profiles[name];
    provider = profile.provider;
  } else return undefined;

  const sources: Record<string, string> = { provider: profileName ? `profile ${profileName}` : "env VINE_EMBEDDER" };
  const from = (field: string, envName: string, fromProfile: unknown, fallback?: { value: unknown; from: string }) => {
    const e = env[envName];
    if (e !== undefined && e !== "") {
      sources[field] = `env ${envName}`;
      return e;
    }
    if (fromProfile !== undefined) {
      sources[field] = `profile ${profileName}`;
      return fromProfile;
    }
    if (fallback && fallback.value !== undefined) {
      sources[field] = fallback.from;
      return fallback.value;
    }
    return undefined;
  };

  const model = from("model", "VINE_EMBEDDER_MODEL", profile?.model, { value: DEFAULT_MODEL[provider], from: "default" }) as string;
  const providerBase =
    provider === "ollama"
      ? { value: ollamaBase(env.OLLAMA_HOST), from: env.OLLAMA_HOST ? "env OLLAMA_HOST" : "default" }
      : env.OPENAI_BASE_URL
        ? { value: env.OPENAI_BASE_URL, from: "env OPENAI_BASE_URL" }
        : { value: "https://api.openai.com/v1", from: "default" };
  const baseUrl = from("baseUrl", "VINE_EMBEDDER_BASE_URL", profile ? profileBase(profile) : undefined, providerBase) as string;
  const dimensions = num(from("dimensions", "VINE_EMBEDDER_DIMENSIONS", profile?.dimensions?.toString()) as string | undefined, "The vector length");
  const batch = num(from("batch", "VINE_EMBEDDER_BATCH", profile?.batch?.toString()) as string | undefined, "VINE_EMBEDDER_BATCH");
  const envHeaders = headersFrom(env.VINE_EMBEDDER_HEADERS);
  const headers = envHeaders ?? profile?.headers;
  if (envHeaders) sources.headers = "env VINE_EMBEDDER_HEADERS";
  else if (profile?.headers) sources.headers = `profile ${profileName}`;
  const authHeader = from("authHeader", "VINE_EMBEDDER_AUTH_HEADER", profile?.authHeader) as string | undefined;
  const authScheme = from("authScheme", "VINE_EMBEDDER_AUTH_SCHEME", profile?.authScheme) as string | undefined;
  const known = provider === "ollama" ? KNOWN_PREFIXES[model.split(":")[0]!] : undefined;
  const queryPrefix = from("queryPrefix", "VINE_EMBEDDER_QUERY_PREFIX", profile?.queryPrefix, known && { value: known.query, from: `default for ${model}` }) as string | undefined;
  const documentPrefix = from("documentPrefix", "VINE_EMBEDDER_DOCUMENT_PREFIX", profile?.documentPrefix, known && { value: known.document, from: `default for ${model}` }) as
    | string
    | undefined;

  // The key: Vine's variable, else the profile's store, else the provider's own variable.
  let apiKey: string | undefined;
  if (env[KEY_ENV]) {
    apiKey = env[KEY_ENV];
    sources.apiKey = `env ${KEY_ENV}`;
  } else if (profile && profileName && profile.key) {
    const k = profileKey(dataDir, profileName, profile, env);
    if (!k.key)
      throw new Error(
        profile.key.store === "env"
          ? `The embedder profile '${profileName}' takes its key from ${profile.key.env ?? KEY_ENV}, which isn't set where vine runs.`
          : `The embedder profile '${profileName}' keeps its key in the ${profile.key.store}, but it isn't there: add the profile again.`,
      );
    apiKey = k.key;
    sources.apiKey = k.from!;
  } else if (provider === "openai" && env.OPENAI_API_KEY) {
    apiKey = env.OPENAI_API_KEY;
    sources.apiKey = "env OPENAI_API_KEY";
  }

  return {
    provider,
    profile: profileName,
    sources,
    settings: { baseUrl, model, dimensions, apiKey, authHeader, authScheme, headers, queryPrefix, documentPrefix, batch },
  };
}

/** A remote embedder for a name (VINE_EMBEDDER's value) or the active profile; undefined when neither applies. */
export function resolveRemote(name: string | undefined, opts: { dataDir?: string; env?: NodeJS.ProcessEnv } = {}): EmbedderChoice | undefined {
  const r = resolveSettings(name, opts);
  if (!r) return undefined;
  const embedder = new RemoteEmbedder({ ...r.settings, lengthsFile: join(opts.dataDir ?? defaultDataDir(), "embedder-lengths.json") });
  return { embedder, sources: r.sources, why: `${r.profile ? `profile '${r.profile}': ` : ""}${r.settings.model} at ${embedder.remote}; claim text is sent there` };
}
