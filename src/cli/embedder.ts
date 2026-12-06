// `vine embedder`: choose the service that turns text into search vectors.

import { parseArgs } from "node:util";
import { BUILT_IN, chooseEmbedder, embedOne, type EmbedderChoice } from "../core/embed.js";
import { KEY_ENV, PROVIDERS, readProfiles, removeProfile, resolveSettings, saveProfile, useProfile, type Profile, type Provider } from "../core/embed-config.js";
import { defaultDataDir } from "../core/paths.js";
import { keychainTool, SECRET_STORES, type SecretStore } from "../core/secret.js";

const EMBEDDER_USAGE = `Usage:
  vine embedder [show]                Which embedder search uses, and where each setting came from
  vine embedder add NAME --provider openai|ollama [--model M] [--base-url URL] [--dimensions N]
      [--header K=V ...] [--auth-header NAME] [--auth-scheme S] [--query-prefix S] [--document-prefix S]
      [--batch N] [--store keychain|file|env|none] [--key-env VAR] [--use]
                                      Save a profile for an embedding service (asks for the key, unless --store env or none)
  vine embedder use NAME|auto|hash|bge-small|minilm
                                      Use a saved profile, or a built-in embedder, when VINE_EMBEDDER isn't set
  vine embedder test [NAME]           Send one text and report the vector length and time
  vine embedder remove NAME           Delete a profile and the key it kept here

The service sees the text of every claim and question in your contexts on this
machine (other members' copies are not affected). VINE_EMBEDDER and the
VINE_EMBEDDER_* variables override what is saved here; see \`vine help\`.`;

const isLocalHost = (host: string) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?$/.test(host);

/** One line per setting: its value (never a key's) and where it came from. */
function describe(c: EmbedderChoice, name: string | undefined, dataDir: string): string[] {
  const e = c.embedder;
  if (!e.remote) return [`Built-in: ${e.name}${c.why ? ` (${c.why})` : ""}. Text stays on this machine.`];
  const r = resolveSettings(name, { dataDir })!;
  const s = r.settings;
  const line = (label: string, value: unknown, field: string) => (value === undefined || value === "" ? [] : [`  ${label.padEnd(16)}${String(value).padEnd(40)} ${r.sources[field] ?? ""}`]);
  return [
    `Remote: ${r.profile ? `profile '${r.profile}', ` : ""}${r.provider} protocol. Claim and question text is sent to ${e.remote}.`,
    ...line("provider", r.provider, "provider"),
    ...line("model", s.model, "model"),
    ...line("base URL", s.baseUrl, "baseUrl"),
    ...line("dimensions", s.dimensions, "dimensions"),
    ...line("key", s.apiKey ? "set (hidden)" : "none", "apiKey"),
    ...line("auth header", s.authHeader, "authHeader"),
    ...line("extra headers", s.headers ? Object.keys(s.headers).join(", ") : undefined, "headers"),
    ...line("query prefix", s.queryPrefix ? JSON.stringify(s.queryPrefix) : undefined, "queryPrefix"),
    ...line("document prefix", s.documentPrefix ? JSON.stringify(s.documentPrefix) : undefined, "documentPrefix"),
    ...line("batch", s.batch, "batch"),
    ...(s.apiKey && s.baseUrl.startsWith("http:") && !isLocalHost(e.remote) ? [`  Warning: the key is sent unencrypted (http://) to ${e.remote}.`] : []),
  ];
}

async function test(name: string | undefined, dataDir: string): Promise<number> {
  let c: EmbedderChoice;
  try {
    c = chooseEmbedder(name ?? process.env.VINE_EMBEDDER, { dataDir });
  } catch (e) {
    console.log(`FAIL  ${(e as Error).message}`);
    return 1;
  }
  const e = c.embedder;
  const t0 = Date.now();
  try {
    await e.prepare?.();
    const v = await embedOne(e, "When is the release?", "query");
    if (v?.length !== e.dim) throw new Error(`returned ${v?.length ?? "no"} numbers, not ${e.dim}`);
    console.log(`ok    ${e.name}: ${e.dim} dimensions, ${Date.now() - t0} ms${e.remote ? `, from ${e.remote}` : ", on this machine"}.`);
    return 0;
  } catch (err) {
    console.log(`FAIL  ${e.name}: ${(err as Error).message}`);
    return 1;
  }
}

export async function embedderCommand(args: string[]): Promise<number> {
  const dataDir = defaultDataDir();
  const sub = args[0] ?? "show";
  try {
    switch (sub) {
      case "show": {
        const env = process.env.VINE_EMBEDDER;
        const file = readProfiles(dataDir);
        const c = chooseEmbedder(env, { dataDir });
        console.log(
          env ? `VINE_EMBEDDER=${env} is set where this runs, and decides.` : file.active ? `Active profile: ${file.active} (\`vine embedder use\`).` : "Nothing chosen: the default (auto).",
        );
        for (const l of describe(c, env || undefined, dataDir)) console.log(l);
        const names = Object.keys(file.profiles).sort();
        if (names.length) {
          console.log("\nSaved profiles:");
          for (const n of names) {
            const p = file.profiles[n]!;
            console.log(`  ${n === file.active ? "*" : " "} ${n.padEnd(20)} ${p.provider}, ${p.model ?? "default model"}${p.baseUrl ? ` at ${p.baseUrl}` : ""}, key: ${p.key?.store ?? "none"}`);
          }
        }
        console.log(
          "\nA desktop app started from the Dock or Start menu may not see your shell's variables: a saved profile works everywhere.\n" +
            "Running vine processes keep their embedder until they restart.",
        );
        return 0;
      }
      case "add": {
        const { values, positionals } = parseArgs({
          args: args.slice(1),
          allowPositionals: true,
          options: {
            provider: { type: "string" },
            model: { type: "string" },
            "base-url": { type: "string" },
            dimensions: { type: "string" },
            header: { type: "string", multiple: true },
            "auth-header": { type: "string" },
            "auth-scheme": { type: "string" },
            "query-prefix": { type: "string" },
            "document-prefix": { type: "string" },
            batch: { type: "string" },
            store: { type: "string" },
            "key-env": { type: "string" },
            use: { type: "boolean" },
          },
        });
        const name = positionals[0];
        const provider = values.provider as Provider | undefined;
        if (positionals.length !== 1 || !name || !provider || !(PROVIDERS as readonly string[]).includes(provider)) {
          console.error(EMBEDDER_USAGE);
          return 2;
        }
        const store = (values.store ?? (provider === "ollama" ? "none" : keychainTool() ? "keychain" : "env")) as SecretStore | "none";
        if (store !== "none" && !SECRET_STORES.includes(store)) {
          console.error(`--store is one of keychain, file, env, none: not '${store}'.`);
          return 2;
        }
        const headers: Record<string, string> = {};
        for (const h of values.header ?? []) {
          const i = h.indexOf("=");
          if (i < 1) {
            console.error(`--header takes NAME=VALUE: '${h}'.`);
            return 2;
          }
          headers[h.slice(0, i).trim()] = h.slice(i + 1);
        }
        const whole = (v: string | undefined, what: string) => {
          if (v === undefined) return undefined;
          const n = Number(v);
          if (!Number.isInteger(n) || n < 1) throw new Error(`${what} must be a whole number, not '${v}'.`);
          return n;
        };
        const profile: Profile = {
          provider,
          ...(values.model ? { model: values.model } : {}),
          ...(values["base-url"] ? { baseUrl: values["base-url"] } : {}),
          ...(values.dimensions ? { dimensions: whole(values.dimensions, "--dimensions") } : {}),
          ...(Object.keys(headers).length ? { headers } : {}),
          ...(values["auth-header"] ? { authHeader: values["auth-header"] } : {}),
          ...(values["auth-scheme"] !== undefined ? { authScheme: values["auth-scheme"] } : {}),
          ...(values["query-prefix"] !== undefined ? { queryPrefix: values["query-prefix"] } : {}),
          ...(values["document-prefix"] !== undefined ? { documentPrefix: values["document-prefix"] } : {}),
          ...(values.batch ? { batch: whole(values.batch, "--batch") } : {}),
          ...(store === "none" ? {} : { key: { store, ...(store === "env" ? { env: values["key-env"] ?? KEY_ENV } : {}) } }),
        };
        let key: string | undefined;
        if (store === "keychain" || store === "file") {
          const { readHidden } = await import("./prompt.js");
          key = (await readHidden(`API key for ${name} (not shown): `)).trim();
          if (!key) {
            console.error("No key was given.");
            return 1;
          }
        }
        saveProfile(dataDir, name, profile, key);
        const kept = { keychain: "in your keychain", file: "in a file only you can read", env: `nowhere: set ${values["key-env"] ?? KEY_ENV} where vine runs`, none: "nowhere (none is sent)" }[store];
        console.log(`Saved embedder profile '${name}'. Key kept ${kept}.`);
        if (values.use) {
          useProfile(dataDir, name);
          console.log(`'${name}' is now used when VINE_EMBEDDER isn't set. Each context makes its search vectors again with it the next time it opens.`);
        } else console.log(`Use it with \`vine embedder use ${name}\`, or VINE_EMBEDDER=${name}.`);
        return test(name, dataDir);
      }
      case "use": {
        const name = args[1];
        if (!name || args.length > 2) {
          console.error(EMBEDDER_USAGE);
          return 2;
        }
        useProfile(dataDir, name);
        console.log(
          name === "auto"
            ? "Back to the default (auto): the built-in sentence model when it runs here, else the built-in hash."
            : `'${name}' is now used when VINE_EMBEDDER isn't set.${BUILT_IN.includes(name) ? "" : " Each context makes its search vectors again with it the next time it opens."}`,
        );
        if (process.env.VINE_EMBEDDER) console.log(`Note: VINE_EMBEDDER=${process.env.VINE_EMBEDDER} is set here, and overrides this.`);
        console.log("Running vine processes keep their embedder until they restart.");
        return 0;
      }
      case "test":
        return test(args[1], dataDir);
      case "remove": {
        const name = args[1];
        if (!name) {
          console.error(EMBEDDER_USAGE);
          return 2;
        }
        console.log(removeProfile(dataDir, name) ? `Removed embedder profile '${name}' and the key it kept here.` : `There's no embedder profile '${name}'.`);
        return 0;
      }
      default:
        console.log(EMBEDDER_USAGE);
        return sub === "help" || sub === "--help" || sub === "-h" ? 0 : 2;
    }
  } catch (e) {
    console.error((e as Error).message);
    return 1;
  }
}
