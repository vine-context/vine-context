import { describe, expect, it } from "vitest";
import { Graph } from "../src/core/graph.js";
import { claimsPack } from "../src/core/pack.js";
import { defaultReranker, ModelReranker, rerankRows, RERANKER, type Reranker } from "../src/core/rerank.js";
import { act, alice, reader, tempDir } from "./helpers.js";

type Row = Record<string, any>;

/** Scores a text by how many of the query's words it holds, and counts what it was shown. */
class WordReranker implements Reranker {
  readonly name = "words";
  seen: string[][] = [];
  constructor(private readonly prefer?: RegExp) {}
  score(query: string, texts: string[]): number[] {
    this.seen.push(texts);
    return texts.map((t) => (this.prefer?.test(t) ? 10 : 0) + query.toLowerCase().split(/\W+/).filter((w) => w && t.toLowerCase().includes(w)).length);
  }
}

async function seed(g: Graph, n = 6) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) ids.push(((await act(g, "add_claim", { text: `Release note ${i}: the release train item number ${i}.` }, alice)) as Row).id);
  const odd = (await act(g, "add_claim", { text: "The zebra crossing was repainted, says the release team." }, alice)) as Row;
  return { ids, odd: odd.id as string };
}

describe("reranking search", () => {
  it("is asked for by the search tool, over its first twenty results", () => {
    const search = claimsPack().tools.find((t) => t.name === "search")!;
    expect(search.rerank).toEqual({ query: "query", text: "text", limit: "limit", depth: 20 });
    expect(claimsPack().tools.filter((t) => t.rerank).map((t) => t.name)).toEqual(["search"]);
  });

  it("puts the reranker's best first, shows it more rows than were asked for, and returns as many as asked", async () => {
    const reranker = new WordReranker(/zebra/);
    const g = await Graph.open({ dataDir: tempDir(), name: "rr", reranker });
    const { odd } = await seed(g);
    const plain = (await (await Graph.open({ dataDir: g.dir.replace(/\/graphs\/rr$/, ""), name: "rr", reranker: null })).call("search", { query: "release train", limit: 2 }, reader)) as Row[];
    expect(plain).toHaveLength(2);
    expect(plain.map((r) => r.id)).not.toContain(odd);
    expect(plain[0]).not.toHaveProperty("rerank");

    const found = (await g.call("search", { query: "release train", limit: 2 }, reader)) as Row[];
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ id: odd });
    expect(found[0]!.rerank).toBeGreaterThan(found[1]!.rerank);
    // It read all seven results, not the two asked for.
    expect(reranker.seen.at(-1)).toHaveLength(7);
  });

  it("keeps search's order when the reranker fails, and for a graph given none", async () => {
    const broken: Reranker = {
      name: "broken",
      score() {
        throw new Error("no model");
      },
    };
    const dataDir = tempDir();
    const g = await Graph.open({ dataDir, name: "rr", reranker: broken });
    await seed(g);
    const none = await Graph.open({ dataDir, name: "rr", reranker: null });
    expect(none.reranker).toBeUndefined();
    const a = (await g.call("search", { query: "release train", limit: 3 }, reader)) as Row[];
    const b = (await none.call("search", { query: "release train", limit: 3 }, reader)) as Row[];
    expect(a.map((r) => r.id)).toEqual(b.map((r) => r.id));
    expect(a).toHaveLength(3);
  });

  it("orders rows by score, ties in search's order, and rounds the score", () => {
    const r: Reranker = { name: "fixed", score: (_q, texts) => texts.map((t) => Number(t)) };
    const rows = ["1", "3.14159", "3.14159", "-2"].map((text, i) => ({ id: i, text }));
    expect(rerankRows(r, "q", rows, "text", 3)).toEqual([
      { id: 1, text: "3.14159", rerank: 3.142 },
      { id: 2, text: "3.14159", rerank: 3.142 },
      { id: 0, text: "1", rerank: 1 },
    ]);
    expect(rerankRows(r, "q", rows.slice(0, 1), "text", 3)).toEqual([{ id: 0, text: "1" }]);
  });

  it("is off with VINE_RERANK=off", () => {
    expect(defaultReranker(undefined, { VINE_RERANK: "off" })).toBeUndefined();
  });
});

// Does the reranker load on this machine? With VINE_TEST_EMBEDDER set (the embedder workflow) it must: the test fails, not skips.
const runs = (() => {
  if (process.env.VINE_TEST_EMBEDDER) return true;
  try {
    return new ModelReranker().score("hello", ["hello graph"]).length === 1;
  } catch {
    return false;
  }
})();

describe("the TinyBERT reranker", () => {
  it.skipIf(!runs)("scores the text that answers the question above the ones that don't", () => {
    const r = new ModelReranker();
    expect(r.name).toBe(RERANKER.name);
    const texts = ["Our office is closed on public holidays.", "The release is scheduled for the first week of December.", "We chose Postgres over MongoDB for the billing service."];
    const scores = r.score("When do we ship the release?", texts);
    expect(scores).toHaveLength(3);
    expect(scores.indexOf(Math.max(...scores))).toBe(1);
    expect(r.score("anything", [])).toEqual([]);
    // The same pair scores the same alone as in a batch.
    expect(r.score("When do we ship the release?", [texts[1]!])[0]).toBeCloseTo(scores[1]!, 4);
  });

  it.skipIf(!runs)("reorders a graph's search", async () => {
    const g = await Graph.open({ dataDir: tempDir(), name: "real", reranker: new ModelReranker() });
    const release = (await act(g, "add_claim", { text: "The release is scheduled for the first week of December." }, alice)) as Row;
    await act(g, "add_claim", { text: "The release notes template lives in the docs folder." }, alice);
    await act(g, "add_claim", { text: "Release managers rotate every month." }, alice);
    const found = (await g.call("search", { query: "What date is the release?" }, reader)) as Row[];
    expect(found[0]).toMatchObject({ id: release.id });
    expect(found[0]!.rerank).toBeGreaterThan(found[1]!.rerank);
  });
});
