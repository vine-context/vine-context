import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { chooseEmbedder, contentWords, embedderDir, HashEmbedder, LocalEmbedder, makeEmbedder, ModelEmbedder, MODELS, platformPackage } from "../src/core/embed.js";
import { Graph } from "../src/core/graph.js";
import { act, alice, reader, tempDir } from "./helpers.js";

type Row = Record<string, any>;

/** Sorts texts into three topics by keyword, so "ship" lands on "release" without sharing a word. */
class TopicEmbedder extends LocalEmbedder {
  readonly name = "topic-4";
  readonly dim = 4;
  embedText(text: string): number[] | null {
    if (/ship|release/i.test(text)) return [1, 0, 0, 0];
    if (/database|postgres/i.test(text)) return [0, 1, 0, 0];
    return [0, 0, 1, 0];
  }
}

const vectorLengths = (g: Graph) =>
  (g as any).conn.query("MATCH (n:Claim|Question) RETURN DISTINCT size(n.embedding) AS d").rows.map((r: Row) => Number(r.d));

async function seed(g: Graph) {
  const release = (await act(g, "add_claim", { text: "The release is scheduled for the first week of December." }, alice)) as Row;
  await act(g, "add_claim", { text: "We chose Postgres over MongoDB for the billing service." }, alice);
  await act(g, "add_claim", { text: "Our office is closed on public holidays." }, alice);
  await act(g, "ask_question", { text: "Who approves the holiday roster?" }, alice);
  return release;
}

describe("embedders", () => {
  it("takes the hash embedder by name, and names the ones it knows", () => {
    expect(makeEmbedder("hash").name).toBe("hash-256-v2");
    expect(chooseEmbedder("hash").why).toBeUndefined();
    expect(() => makeEmbedder("nope")).toThrow(/Unknown embedder 'nope'. Available: auto, hash, bge-small, minilm, openai, ollama\./);
  });

  it("by default takes the sentence model when its package is installed, else the hash, and says which", () => {
    const before = process.env.VINE_EMBEDDER_DIR;
    try {
      // Nowhere to find the model: the hash, with the reason.
      process.env.VINE_EMBEDDER_DIR = tempDir();
      const warned: string[] = [];
      const fallback = makeEmbedder("auto", (w) => warned.push(w)); // the tests run with VINE_EMBEDDER=hash
      expect(fallback).toBeInstanceOf(HashEmbedder);
      expect(warned).toEqual([expect.stringMatching(/package isn't installed, so search matches words, not meaning/)]);
      expect(chooseEmbedder("auto").why).toMatch(new RegExp(`the ${platformPackage()} package isn't installed`));

      // The model, where this machine has it (npm installs the platform package as an optional dependency).
      delete process.env.VINE_EMBEDDER_DIR;
      const spec = MODELS["bge-small"]!;
      const installed = existsSync(join(embedderDir(), "models", spec.dir, spec.file));
      const c = chooseEmbedder("auto");
      // Installed, but its addon doesn't load on this machine (an older glibc, say): the hash, with that reason.
      if (installed && !runs("bge-small")) {
        expect(c.embedder).toBeInstanceOf(HashEmbedder);
        expect(c.why).toMatch(/is installed but doesn't run here/);
      } else if (installed) {
        expect(c.embedder).toBeInstanceOf(ModelEmbedder);
        expect(c.embedder.name).toBe(spec.name);
        expect(c.why).toMatch(/installed with vine: search matches meaning/);
      } else expect(c.embedder).toBeInstanceOf(HashEmbedder);
    } finally {
      if (before === undefined) delete process.env.VINE_EMBEDDER_DIR;
      else process.env.VINE_EMBEDDER_DIR = before;
    }
  });

  it("says how to install a model embedder that is not on this machine", () => {
    expect(() => new ModelEmbedder(MODELS["bge-small"]!, tempDir())).toThrow(
      /not installed on this machine.*Install vine-context-embedder-\w+-\w+ beside vine-context.*npm run build:embedder/s,
    );
  });

  it("looks in VINE_EMBEDDER_DIR first, then the installed platform package, then a checkout's build folder", () => {
    expect(platformPackage()).toBe(`vine-context-embedder-${process.platform}-${process.arch}`);
    const before = process.env.VINE_EMBEDDER_DIR;
    try {
      process.env.VINE_EMBEDDER_DIR = "/somewhere/else";
      expect(embedderDir()).toBe("/somewhere/else");
      delete process.env.VINE_EMBEDDER_DIR;
      // npm installs the platform package as an optional dependency where one is published for this machine.
      let installed: string | undefined;
      try {
        installed = dirname(createRequire(join(process.cwd(), "package.json")).resolve(`${platformPackage()}/package.json`));
      } catch {}
      expect(embedderDir()).toBe(installed ?? join(process.cwd(), "native", "embedder", "dist"));
    } finally {
      if (before === undefined) delete process.env.VINE_EMBEDDER_DIR;
      else process.env.VINE_EMBEDDER_DIR = before;
    }
  });
});

describe("the words a search matches on", () => {
  it("drops pronouns, auxiliaries and other grammar words, but keeps all words when nothing else is left", () => {
    expect(contentWords("When do we ship?")).toEqual(["ship"]);
    expect(contentWords("Should you and I take it to them?")).toEqual(["take"]);
    expect(contentWords("We'll ship the release after they've tested it")).toEqual(["ship", "release", "tested"]);
    expect(contentWords("who are we?")).toEqual(["who", "are", "we"]);
  });

  it("gives a text that shares only a pronoun with the query no keyword match, so the vectors decide", async () => {
    const g = await Graph.open({ dataDir: tempDir(), name: "stopwords", embedder: new TopicEmbedder() });
    const release = await seed(g);
    // "we" is the only word "When do we ship?" shares with "We chose Postgres…"; the release claim's vector is the match.
    const found = (await act(g, "search", { query: "When do we ship?" }, reader)) as Row[];
    expect(found[0]).toMatchObject({ id: release.id });
    const postgres = found.find((r) => /Postgres/.test(r.text));
    const office = found.find((r) => /office/.test(r.text));
    // Neither shares a content word with the query, so neither gets a keyword score on top of its vector one.
    expect(postgres!.score).toBeLessThan(found[0]!.score);
    expect(Math.abs(postgres!.score - office!.score)).toBeLessThan(0.002);
  });
});

describe("changing a graph's embedder", () => {
  it("rebuilds every vector and the index on the next open, and back again", async () => {
    const dataDir = tempDir();
    const g1 = await Graph.open({ dataDir, name: "swap" });
    const release = await seed(g1);
    expect(vectorLengths(g1)).toEqual([256]);

    const g2 = await Graph.open({ dataDir, name: "swap", embedder: new TopicEmbedder() });
    expect((await g2.info()).embedder).toBe("topic-4");
    expect(vectorLengths(g2)).toEqual([4]);
    // No word in common with the claim: only the new vectors can find it.
    const found = (await act(g2, "search", { query: "ship" }, reader)) as Row[];
    expect(found[0]).toMatchObject({ id: release.id });
    // New writes use the new embedder too.
    await act(g2, "add_claim", { text: "The database migration ran on Tuesday." }, alice);
    expect(vectorLengths(g2)).toEqual([4]);

    const g3 = await Graph.open({ dataDir, name: "swap" });
    expect((await g3.info()).embedder).toBe("hash-256-v2");
    expect(vectorLengths(g3)).toEqual([256]);
    const again = (await act(g3, "search", { query: "release December" }, reader)) as Row[];
    expect(again[0]).toMatchObject({ id: release.id });
  });
});

describe("the hash embedder's name", () => {
  it("re-embeds a graph whose vectors the old word list made (hash-256)", async () => {
    const dataDir = tempDir();
    const g1 = await Graph.open({ dataDir, name: "oldhash" });
    await seed(g1);
    (g1 as any).conn.query("MATCH (m:_VineMeta {key: 'meta'}) SET m.embedder = 'hash-256'");
    const logs: string[] = [];
    const g2 = await Graph.open({ dataDir, name: "oldhash", log: (m: string) => logs.push(m) });
    expect(logs).toContainEqual(expect.stringMatching(/made by hash-256; making them again with hash-256-v2/));
    expect((await g2.info()).embedder).toBe("hash-256-v2");
    expect(makeEmbedder("hash-256").name).toBe("hash-256-v2");
  });
});

// Does the model's addon load and embed on this machine? False where it isn't built or installed, and where
// it is but can't load. With VINE_TEST_EMBEDDER naming the model it is taken to: the tests then fail, not skip.
const runs = (short: string) => {
  if (process.env.VINE_TEST_EMBEDDER === short) return true;
  try {
    return new ModelEmbedder(MODELS[short]!).embedText("hello graph")?.length === MODELS[short]!.dim;
  } catch {
    return false;
  }
};

describe.each(Object.keys(MODELS))("the %s model embedder", (short) => {
  it.skipIf(!runs(short))("embeds to unit vectors that rank by meaning", () => {
    const e = makeEmbedder(short) as LocalEmbedder;
    expect(e.name).toBe(MODELS[short]!.name);
    const v = e.embedText("The release is scheduled for the first week of December.")!;
    expect(v).toHaveLength(e.dim);
    expect(Math.sqrt(v.reduce((s, x) => s + x * x, 0))).toBeCloseTo(1, 4);
    expect(e.embedText("…")).toBeNull();
    const cos = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);
    const q = e.embedText("When do we ship?")!;
    expect(cos(q, v)).toBeGreaterThan(cos(q, e.embedText("We chose Postgres over MongoDB for the billing service.")!));
    // The recorded name finds the same embedder.
    expect(makeEmbedder(e.name).name).toBe(e.name);
  });

  it.skipIf(!runs(short))("takes over a graph written with the hash embedder", async () => {
    const dataDir = tempDir();
    const release = await seed(await Graph.open({ dataDir, name: "upgrade" }));
    const g = await Graph.open({ dataDir, name: "upgrade", embedder: makeEmbedder(short) });
    expect((await g.info()).embedder).toBe(MODELS[short]!.name);
    expect(vectorLengths(g)).toEqual([384]);
    // Shares no content word with any claim, so the full-text half of the hybrid search stays out of it.
    const found = (await act(g, "search", { query: "When does it launch?" }, reader)) as Row[];
    expect(found[0]).toMatchObject({ id: release.id });
  });
});

describe("searching what has ended", () => {
  it("leaves out withdrawn claims unless include_ended, and says which rows are current", async () => {
    const g = await Graph.open({ dataDir: tempDir(), name: "ended", embedder: new TopicEmbedder() });
    const release = await seed(g);
    await act(g, "withdraw", { id: release.id, reason: "The date moved" }, alice);
    // No word in common with the claim: only its vector can find it.
    const now = (await act(g, "search", { query: "ship" }, reader)) as Row[];
    expect(now.map((r) => r.id)).not.toContain(release.id);
    expect(now.every((r) => r.current === true)).toBe(true);
    const all = (await act(g, "search", { query: "ship", include_ended: true }, reader)) as Row[];
    expect(all[0]).toMatchObject({ id: release.id, current: false });
  });
});
