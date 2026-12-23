// `vine doctor`: can this machine run vine, and will its network let members
// connect? Also run inline by `vine setup`.

import { packageInfo } from "../core/package-root.js";
import { latestRelease, NO_UPDATE_CHECK_ENV, releaseSource, updateCheckOff, updateLine } from "../core/update.js";
import { compareVersions, installedPlugins, versionMismatch } from "../core/versions.js";

type CheckLevel = "ok" | "warn" | "fail";

interface CheckResult {
  name: string;
  level: CheckLevel;
  detail: string;
}

export interface DoctorResult {
  checks: CheckResult[];
  failed: number;
  /** The network check, when it ran. */
  network?: import("../p2p/netcheck.js").NetCheck;
}

/** A check that passes but wants a word said: shown as "warn", not counted as failed. */
class Warn extends Error {}

const tag: Record<CheckLevel, string> = { ok: "ok   ", warn: "warn ", fail: "FAIL " };

export async function runDoctor(
  o: {
    print?: (line: string) => void;
    network?: boolean;
    env?: NodeJS.ProcessEnv;
    home?: string;
    fetchLatest?: () => Promise<string | undefined>;
    /** Run only the checks with these names (tests). */
    checks?: string[];
  } = {},
): Promise<DoctorResult> {
  const checks: CheckResult[] = [];
  const out: DoctorResult = { checks, failed: 0 };
  const check = async (name: string, fn: () => Promise<string> | string) => {
    if (o.checks && !o.checks.includes(name)) return;
    // Some checks hold the thread for a while: let a spinner turn between them.
    await new Promise((r) => setImmediate(r));
    let r: CheckResult;
    try {
      r = { name, level: "ok", detail: await fn() };
    } catch (e) {
      r = { name, level: e instanceof Warn ? "warn" : "fail", detail: (e as Error).message };
    }
    checks.push(r);
    if (r.level === "fail") out.failed++;
    o.print?.(`${tag[r.level]} ${name}: ${r.detail}`);
  };
  const pkg = packageInfo();

  await check("node", () => {
    const major = Number(process.versions.node.split(".")[0]);
    if (major < 20) throw new Error(`Node ${process.versions.node}; vine needs Node 20 or later`);
    return `${process.versions.node} on ${process.platform}-${process.arch}`;
  });
  await check("vine-context", () => pkg.version);
  if (o.network !== false) {
    await check("latest release", async () => {
      const env = o.env ?? process.env;
      if (updateCheckOff(env)) return `not checked (${NO_UPDATE_CHECK_ENV} is set)`;
      const { defaultDataDir } = await import("../core/graph.js");
      const latest = await latestRelease({ dataDir: defaultDataDir(), current: pkg.version, env, fresh: true, fetchLatest: o.fetchLatest });
      const from = releaseSource();
      if (!latest) return from === "npm" ? "couldn't reach npm's registry to compare" : "couldn't find a release with this platform's bundle on GitHub to compare";
      const order = compareVersions(latest, pkg.version);
      if (order > 0) throw new Warn(updateLine(latest, pkg.version));
      return order === 0 ? `${pkg.version} is the latest` : `${pkg.version} is ahead of the latest on ${from} (${latest})`;
    });
  }
  // The plugin runs whatever `vine` is on the PATH, so the two can be different versions.
  await check("agent plugin", async () => {
    const plugins = installedPlugins(o.env, o.home);
    // The plugin comes from the repository, which is a release ahead while that release is being
    // built: with nothing newer to update vine to, there is nothing to warn about.
    const newest = plugins.map((p) => p.version).sort(compareVersions).at(-1);
    if (newest && compareVersions(newest, pkg.version) > 0 && plugins.every((p) => compareVersions(p.version, pkg.version) >= 0) && !updateCheckOff(o.env)) {
      const { defaultDataDir } = await import("../core/graph.js");
      const latest = await latestRelease({ dataDir: defaultDataDir(), current: pkg.version, env: o.env, fresh: true, fetchLatest: o.fetchLatest });
      if (latest && compareVersions(latest, pkg.version) <= 0) return `${plugins.map((p) => `${p.agent} ${p.version}`).join(", ")}: the next release, which isn't out yet. vine ${pkg.version} is the latest until then`;
    }
    if (!plugins.length) return "none found for Claude Code or Codex (`vine setup` installs it)";
    const wrong = plugins.map((p) => versionMismatch(p.version, pkg.version, p.agent)).filter(Boolean);
    if (wrong.length) throw new Warn(wrong.join(" "));
    return `${plugins.map((p) => `${p.agent} ${p.version}`).join(", ")}: the same version as vine`;
  });
  await check("relate", async () => {
    const { loadRelate } = await import("../core/relate.js");
    const R = await loadRelate();
    const conn = R.Database.open(":memory:").connect();
    conn.query("CREATE FULLTEXT INDEX t IF NOT EXISTS FOR (n:T) ON EACH [n.text]");
    conn.query(
      "CREATE VECTOR INDEX v IF NOT EXISTS FOR (n:T) ON (n.e) OPTIONS {indexConfig: {`vector.dimensions`: 2, `vector.similarity_function`: 'cosine'}}",
    );
    conn.query("CREATE (:T {text: 'hello graph', e: [1.0, 0.0]})");
    const r = conn.query(
      "MATCH (n:T) SEARCH n IN (COMBINE (VECTOR INDEX v FOR [1.0, 0.0] LIMIT 5 WEIGHT 1, " +
        "FULLTEXT INDEX t FOR 'hello' LIMIT 5 WEIGHT 1) USING WRRF WITH CONSTANT 60 LIMIT 5) SCORE AS s RETURN count(n) AS n",
    );
    if (Number(r.rows[0]?.n) !== 1) throw new Error("hybrid search returned nothing");
    return "embedded store, vector + full-text + COMBINE hybrid search";
  });
  await check("webrtc", async () => {
    const rtc = (await import("../p2p/rtc.js")).default;
    const pc = new rtc.PeerConnection("doctor", { iceServers: [] });
    pc.createDataChannel("probe");
    pc.close();
    return "WebRTC data channels available";
  });
  await check("model", async () => {
    const { claimsPack } = await import("../core/pack.js");
    const p = claimsPack();
    return `${p.model.title}: ${p.tools.length} tools`;
  });
  await check("search embedder", async () => {
    const { chooseEmbedder, embedOne } = await import("../core/embed.js");
    const { embedder: e, why } = chooseEmbedder();
    await e.prepare?.();
    const v = await embedOne(e, "hello graph", "query");
    if (v?.length !== e.dim) throw new Error(`${e.name} returned ${v?.length ?? "no"} numbers, not ${e.dim}`);
    if (e.remote) return `${why ?? e.name} (${e.dim} dimensions; \`vine embedder show\` says where each setting came from)`;
    if (why) return why;
    return e.name.startsWith("hash-256") ? `${e.name} (VINE_EMBEDDER=hash; matches words, not meaning)` : `${e.name} (VINE_EMBEDDER; ${e.dim} dimensions, matches meaning)`;
  });
  await check("search reranker", async () => {
    const { defaultReranker } = await import("../core/rerank.js");
    if (/^(off|0|false|no)$/i.test(process.env.VINE_RERANK ?? "")) return "off (VINE_RERANK)";
    const r = defaultReranker();
    if (!r) return "none on this machine: search keeps its own order (it comes with the embedder package)";
    const [near, far] = r.score("When do we ship?", ["The release is in the first week of December.", "The office is closed on public holidays."]);
    if (!(near! > far!)) throw new Error(`${r.name} scored an unrelated text higher (${near} against ${far})`);
    return `${r.name} (reorders the first results of a search)`;
  });
  await check("data directory", async () => {
    const { defaultDataDir } = await import("../core/graph.js");
    const { mkdirSync, accessSync, constants } = await import("node:fs");
    const dir = defaultDataDir();
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.W_OK);
    return dir;
  });

  const { defaultDataDir } = await import("../core/graph.js");
  const ice = await import("../p2p/ice.js");
  const summary = ice.resolveIce(defaultDataDir()).summary;

  if (o.network !== false) {
    await check("network", async () => {
      const { checkNetwork } = await import("../p2p/netcheck.js");
      const stun = summary.stun.length >= 2 ? summary.stun : ice.DEFAULT_STUN;
      const n = await checkNetwork({ stun });
      out.network = n;
      if (n.relaysUp === 0) throw new Error(n.summary);
      if (n.needsTurn && !summary.turn) throw new Warn(`${n.summary} Set one up with \`vine turn set --provider cloudflare\` (only one machine in a pair needs it).`);
      return n.needsTurn ? `${n.summary} A TURN server is set, so that's covered.` : n.summary;
    });
  }

  await check("turn server", async () => {
    if (summary.source === "env") return `VINE_ICE is set (${summary.turn ?? "no TURN server"})`;
    if (!summary.turn) return "none set: members connect directly (`vine turn set --provider cloudflare` adds one)";
    const r = await ice.checkStoredTurn(defaultDataDir());
    if (!r.ok) throw new Error(`${summary.turn}: ${r.error}`);
    return `${summary.turn} answered and lent a relay address`;
  });
  return out;
}
