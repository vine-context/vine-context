// Vine Context in a browser: this worker is a whole vine machine. It runs the
// same host as `vine` in a terminal (src/host/host.ts, unchanged), with the
// Node parts it needs supplied by platform/: files in memory saved to OPFS,
// the WASM build of Relate, WebRTC and WebSocket from the browser, and the
// local socket as an in-memory pair. The page talks to it in messages.
import "./platform/globals.js";
import { forBrowser } from "./platform/wording.js";
import modelYaml from "../../models/temporal-claims/model.yaml";
import toolsYaml from "../../models/temporal-claims/tools.yaml";
import instructions from "../../models/temporal-claims/instructions.md";
import { version } from "../../package.json";
import { fingerprint, loadIdentity, NAME_RE, setName } from "../../src/core/identity.js";
import { startingName } from "./app/names.js";
import { LocalHost } from "../../src/host/client.js";
import { Host, placeReplica, type HostOptions } from "../../src/host/host.js";
import { hostDir } from "../../src/host/state.js";
import { joinWithCode } from "../../src/p2p/join.js";
import { DEFAULT_STUN } from "../../src/p2p/ice.js";
import { parseCode } from "../../src/p2p/link.js";
import { nostrSignaller } from "../../src/p2p/signal.js";
import { fromPage } from "./platform/datachannel.js";
import { existsSync, mkdirSync, readdirSync, rmSync, seed, writeFileSync } from "./platform/fs.js";
import { persist, saveEverywhere } from "./platform/persist.js";
import { loadModel, modelState, ready } from "./platform/embed.js";
import { counts, failNext, onBroken, onStore, prepareStore, removeStore, reopenStore } from "./platform/relate.js";
import { loadReranker, rerank, RERANK_DEPTH, rerankState } from "./platform/rerank.js";

const DATA = "/data";
let profile = "main";
const hosts = new Map<string, { host: Host; local: LocalHost; ice?: Ice }>();
/** A context whose store is being rebuilt: requests for it wait for this. */
const recovering = new Map<string, Promise<void>>();
const recoveries = new Map<string, number>();
const MAX_RECOVERIES = 3;
const storeDir = (name: string) => `${DATA}/graphs/${name}`;
/** The name a context's store has in OPFS, under relate/. */
const storeName = (name: string) => `vine-${profile}-${name}`.slice(0, 64);
const post = (m: unknown) => (self as unknown as Worker).postMessage(m);
const log = (context: string, msg: string) => post({ event: "log", data: { context, msg } });

interface Ice {
  servers?: (string | { hostname: string; port: number; username?: string; password?: string; relayType?: string })[];
  policy?: "all" | "relay";
}

/** Search by meaning (the sentence model) or by words (the built-in embedder). */
let useModel = true;

/** The STUN and TURN servers this browser was told to use (the page keeps them), for every context and join. */
let defaultIce: Ice | undefined;

/** Put search results in the reranker's order (see platform/rerank.ts). */
let useRerank = false;

/** Tells the page how a model's download is going. */
const downloading = (model: "embedder" | "reranker") => (p: { file?: string; progress?: number; loaded?: number; total?: number; status?: string }) =>
  post({ event: "download", data: { model, file: p.file, status: p.status, progress: p.progress, loaded: p.loaded, total: p.total } });

/** Fetches the models this browser was set up to use (the Set up screen calls this, and shows the progress). */
async function prepareModels(p: { embedder?: boolean; reranker?: boolean }) {
  const out: Record<string, unknown> = {};
  if (p.embedder) {
    await loadModel(downloading("embedder"));
    out.embedder = { ...modelState };
    for (const name of hosts.keys()) backfill(name);
  }
  if (p.reranker) {
    await loadReranker(downloading("reranker"));
    out.reranker = { ...rerankState };
  }
  useRerank = Boolean(p.reranker);
  return out;
}

/**
 * The example that ships with vine, for a profile of its own: its creator's throwaway key becomes this
 * profile's identity (as it does for an agent pointed at the example in a terminal), so the visitor can
 * change anything in it, and its change log is placed as a replica for the host to build the store from.
 * It is not shared: every visitor has the same key and the same context, so two that shared it would be one.
 */
async function placeExample(chosen: string | undefined) {
  const res = await fetch(new URL("./example.json", self.location.href));
  if (!res.ok) throw new Error(`The example isn't here (${res.status}).`);
  const example = (await res.json()) as { identity: Record<string, string>; group: { id: string; name: string; secret: string }; changes: never[] };
  mkdirSync(DATA, { recursive: true });
  // The visitor is the example's creator, under their own name (the host renames the creator when it starts),
  // or a random one: never a name another of the example's members has.
  const others = (example.changes as { kind: string; body?: { name?: string } }[]).filter((c) => c.kind === "add_member" && c.body?.name).map((c) => c.body!.name!);
  const name = startingName(chosen, (n) => NAME_RE.test(n), others);
  writeFileSync(`${DATA}/identity.json`, JSON.stringify({ ...example.identity, name }, null, 1) + "\n");
  const dir = hostDir(DATA, example.group.name);
  if (!placeReplica(DATA, example.group.name, example.group, example.changes, example.identity.publicKey)) throw new Error("This profile already has a different context with the example's name.");
  writeFileSync(`${dir}/sharing.json`, JSON.stringify({ on: false }) + "\n");
}
async function boot(p: { profile?: string; user?: string; /** The name chosen in this browser, for a profile that has no identity yet. */ name?: string; embedder?: "model" | "words"; rerank?: boolean; defer?: boolean; ice?: Ice; example?: boolean }) {
  useRerank = Boolean(p.rerank);
  defaultIce = p.ice?.servers?.length ? p.ice : undefined;
  profile = /^[a-z0-9]{1,12}$/.test(p.profile ?? "") ? p.profile! : "main";
  useModel = p.embedder !== "words";
  process.env.VINE_EMBEDDER = useModel ? "model" : "hash";
  // Fetched now, in the background: by the first search it is usually there.
  // `defer` leaves the fetching to the Set up screen, which asks first.
  if (useModel && !p.defer) void loadModel().catch((e) => log("model", `the sentence model didn't load (${e.message ?? e}): search matches words until it does`));
  if (useRerank && !p.defer) void loadReranker().catch((e) => log("model", `the reranker didn't load (${e.message ?? e}): search keeps its own order`));
  process.env.VINE_NO_UPDATE_CHECK = "1";
  if (p.user) process.env.VINE_USER = p.user;
  // What vine ships with, where it looks for it (src/core/package-root.ts walks up from this script to package.json).
  seed({
    "/package.json": JSON.stringify({ name: "vine-context", version }),
    "/models/temporal-claims/model.yaml": modelYaml,
    "/models/temporal-claims/tools.yaml": toolsYaml,
    "/models/temporal-claims/instructions.md": instructions,
  });
  const saved = await persist(`vine-${profile}`, DATA);
  // Only into a profile that has nothing: never over an identity someone already has.
  if (!existsSync(`${DATA}/identity.json`)) {
    if (p.example) await placeExample(p.name);
    // A new identity starts with the name chosen in this browser, or a random first name until the page asks.
    else setName(DATA, startingName(p.name, (n) => NAME_RE.test(n)));
  }
  const me = loadIdentity(DATA);
  return { profile, version, saved_files: saved.files, slots_readable: saved.slots_readable, from_copy: saved.from_copy, name: me.name, fingerprint: fingerprint(me.publicKey), contexts: contexts() };
}

const contexts = (): string[] => (existsSync(`${DATA}/hosts`) ? readdirSync(`${DATA}/hosts`) : []);

async function start(name: string, ice: Ice | undefined = defaultIce) {
  if (hosts.has(name)) return info(name);
  // Relate's OPFS database opens async and vine opens its store synchronously: so, first.
  await prepareStore(storeDir(name), storeName(name), new URL("./relate_bg.wasm", self.location.href));
  const options: HostOptions = { dataDir: DATA, graph: name, idleSeconds: 0, tab: true, signal: nostrSignaller, log: (m) => log(name, m) };
  if (ice?.servers) options.ice = Object.assign(() => ({ servers: ice.servers as never, ...(ice.policy ? { policy: ice.policy } : {}) }), {});
  const host = await Host.start(options);
  const local = await LocalHost.connect(host.socket);
  local.on("event", (e: { event: string; data: unknown }) => post({ event: e.event, data: { context: name, ...(e.data as object) } }));
  hosts.set(name, { host, local, ice });
  local.on("event", (e: { event: string }) => e.event === "changed" && backfill(name));
  backfill(name);
  return info(name);
}

/** The inputs a vector is made from, by tool: made ready before the call, since vine asks for them synchronously. */
const EMBEDS: Record<string, string> = { add_claim: "text", ask_question: "text", search: "query" };
const filling = new Set<string>();

/**
 * Gives a vector to each claim and question saved without one: those that came from
 * other members, and all of them after a store is rebuilt or first takes the model.
 */
function backfill(name: string) {
  if (!useModel || filling.has(name)) return;
  filling.add(name);
  void (async () => {
    const dir = storeDir(name);
    const tried = new Set<string>();
    try {
      for (;;) {
        const rows = onStore(dir, "MATCH (n:Claim|Question) WHERE n.embedding IS NULL AND n.text IS NOT NULL AND NOT n.id IN $tried RETURN n.id AS id, n.text AS text LIMIT 25", { tried: [...tried] });
        if (!rows.length) break;
        for (const r of rows) {
          tried.add(r.id);
          const v = await ready(r.text);
          // The store may have been rebuilt, or the item given a vector, while the model ran.
          if (v) onStore(dir, "MATCH (n:Claim|Question {id: $id}) WHERE n.embedding IS NULL SET n.embedding = $v", { id: r.id, v });
        }
      }
    } catch (e) {
      log(name, `couldn't fill in search vectors: ${(e as Error).message}`);
    } finally {
      filling.delete(name);
    }
  })();
}

/**
 * A store that broke (a storage error, or a change that failed part-way with no
 * transaction to undo it) is not repaired: the host is stopped, the store emptied,
 * and the host started again, which rebuilds the store from vine's change log.
 */
function recover(name: string, why: string): Promise<void> {
  const running = recovering.get(name);
  if (running) return running;
  const h = hosts.get(name);
  if (!h) return Promise.resolve();
  const n = (recoveries.get(name) ?? 0) + 1;
  recoveries.set(name, n);
  if (n > MAX_RECOVERIES) return Promise.reject(new Error(`The store for '${name}' keeps failing (${why}). Reload the page.`));
  log(name, `the store failed (${why}); rebuilding it from the change log`);
  post({ event: "recovering", data: { context: name, why } });
  const done = (async () => {
    h.local.close();
    h.host.stop();
    hosts.delete(name);
    await reopenStore(storeDir(name));
    await start(name, h.ice);
    post({ event: "recovered", data: { context: name } });
  })().finally(() => recovering.delete(name));
  recovering.set(name, done);
  return done;
}
onBroken((dir, why) => {
  const name = dir.slice(`${DATA}/graphs/`.length);
  // Not from inside the failing call: let it finish with its error first.
  setTimeout(() => void recover(name, why).catch((e) => log(name, String(e.message ?? e))), 0);
});

const info = (name: string) => hosts.get(name)!.local.request("info");

async function join(p: { code: string; ice?: Ice }) {
  p.ice ??= defaultIce;
  const me = loadIdentity(DATA);
  const started = performance.now();
  const welcome = await joinWithCode(parseCode(p.code), me, {
    signal: nostrSignaller,
    ice: p.ice?.servers ? Object.assign(() => ({ servers: p.ice!.servers as never, ...(p.ice!.policy ? { policy: p.ice!.policy } : {}) }), {}) : DEFAULT_STUN,
    about: { agent: "browser", platform: navigator.platform, vine: version },
    log: (m) => log("join", m),
  }).catch((e: Error) => {
    // vine's advice names a terminal command: here the relay is set on the page.
    throw new Error(forBrowser(String(e?.message ?? e)));
  });
  hostDir(DATA, welcome.graph.name);
  if (!placeReplica(DATA, welcome.graph.name, welcome.graph, welcome.changes, me.publicKey)) throw new Error(`This browser already has a different context called '${welcome.graph.name}'.`);
  await start(welcome.graph.name, p.ice);
  return { context: welcome.graph.name, role: welcome.role, changes: welcome.changes.length, seconds: Math.round((performance.now() - started) / 100) / 10 };
}

/**
 * Deletes this browser's copy of a context, as `delete_context` does on a machine (src/mcp/server.ts):
 * its store, its change log, its group and its join codes. It is not leaving the group: nothing is
 * written to the context, so other members keep their copies and still list this browser's person.
 */
async function remove(p: { name: string }) {
  const name = String(p.name ?? "");
  if (!contexts().includes(name)) throw new Error(`This browser has no context called '${name}'.`);
  await recovering.get(name)?.catch(() => undefined);
  const h = hosts.get(name);
  if (h) {
    h.local.close();
    h.host.stop();
    hosts.delete(name);
  }
  recoveries.delete(name);
  // The store first: if its files can't be removed, the context is still whole and can be opened again.
  await removeStore(storeDir(name), storeName(name));
  rmSync(`${DATA}/hosts/${name}`, { recursive: true, force: true });
  rmSync(storeDir(name), { recursive: true, force: true });
  // Over both saved slots and the spare copy, so none of them still holds it.
  await saveEverywhere();
  return { deleted: name, contexts: contexts() };
}

const methods: Record<string, (p: any) => unknown> = {
  boot,
  remove,
  contexts,
  create: (p: { name: string; ice?: Ice }) => start(p.name, p.ice),
  open: (p: { name: string; ice?: Ice }) => start(p.name, p.ice),
  join,
  // The Cypher one of the model's tools runs, step by step, with its fragments written out: for the page to show.
  cypher: (p: { context: string; tool: string }) => {
    const spec = hosts.get(p.context)?.host.graph.tools.find((t) => t.name === p.tool);
    if (!spec) throw new Error(`'${p.context}' has no tool called '${p.tool}' open in this tab.`);
    return { tool: spec.name, steps: spec.steps.map((s) => s.cypher) };
  },
  // Anything the host answers on its local socket: call (a model tool), info, share, set_role, remove …
  request: async (p: { context: string; method: string; params?: unknown }) => {
    const once = async () => {
      const call = p.method === "call" ? (p.params as { tool?: string; args?: Record<string, unknown> }) : undefined;
      const input = useModel && call?.tool ? EMBEDS[call.tool] : undefined;
      if (input) await ready(call!.args?.[input]);
      await recovering.get(p.context);
      const h = hosts.get(p.context);
      if (!h) throw new Error(`'${p.context}' is not open in this tab.`);
      // With the reranker on, search is asked for more than was wanted: the reranker reads those against the
      // question one by one, and the best of them, as many as were asked for, go back in that order.
      const reranking = useRerank && call?.tool === "search" && typeof call.args?.query === "string";
      const wanted = reranking ? Number(call!.args!.limit ?? 10) : 0;
      const params = reranking ? { ...call, args: { ...call!.args, limit: Math.max(wanted, RERANK_DEPTH) } } : p.params;
      const result = await h.local.request(p.method, params);
      if (reranking && Array.isArray(result) && result.length > 1) {
        const scores = await rerank(call!.args!.query as string, result.map((r) => String(r.text ?? "")));
        if (scores) return result.map((r, i) => ({ ...r, rerank: Math.round(scores[i]! * 1000) / 1000 })).sort((a, b) => b.rerank - a.rerank).slice(0, wanted);
        return result.slice(0, wanted);
      }
      return result;
    };
    try {
      return await once();
    } catch (e) {
      // The store broke under this call: it is rebuilt from the log, and the call made once more.
      if (!/storage error|The local host has stopped/i.test(String((e as Error).message))) throw e;
      await new Promise((r) => setTimeout(r, 0));
      await (recovering.get(p.context) ?? recover(p.context, String((e as Error).message)));
      return once();
    }
  },
  // The name other members see, for every context in this browser. A context that is open takes it now, as a
  // rename in its graph; one that isn't takes it when it next starts. The page stays as it is.
  set_name: async (p: { name: string }) => {
    const name = setName(DATA, p.name);
    await saveEverywhere();
    const failed: { context: string; error: string }[] = [];
    for (const [context, h] of hosts) {
      await recovering.get(context)?.catch(() => undefined);
      await h.local.request("rename", { name }).catch((e: Error) => failed.push({ context, error: String(e?.message ?? e) }));
    }
    return { name, failed };
  },
  stats: () => ({ ...counts, recoveries: Object.fromEntries(recoveries), model: { ...modelState }, reranker: { ...rerankState, on: useRerank } }),
  prepare_models: prepareModels,
  set_rerank: (p: { on: boolean }) => (useRerank = Boolean(p.on)),
  // The reranker's scores for texts against a query, on their own: for measuring it.
  rerank: (p: { query: string; texts: string[] }) => rerank(p.query, p.texts),
  // How many items in a context's store have a search vector, and how many are waiting for one.
  vectors: (p: { context: string }) => onStore(storeDir(p.context), "MATCH (n:Claim|Question) RETURN count(n.embedding) AS have, count(n) AS items, size(collect(n.embedding)[0]) AS dim")[0],
  // Tests: the next statement on a context's store fails as a storage error does.
  fail_store: (p: { context: string }) => failNext(storeDir(p.context)),
};

self.addEventListener("message", (e: MessageEvent<{ id: number; method: string; params?: unknown }>) => {
  // WebRTC lives on the page: what happens on a connection arrives here as a message too.
  if (fromPage(e.data as never)) return;
  const { id, method, params } = e.data;
  void (async () => {
    try {
      const f = methods[method];
      if (!f) throw new Error(`no method '${method}'`);
      post({ id, result: await f(params ?? {}) });
    } catch (err) {
      post({ id, error: String((err as Error)?.message ?? err) });
    }
  })();
});
