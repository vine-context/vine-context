// A claim that repeats a current one is still recorded, and the result says which one it repeats.

import { afterAll, describe, expect, it } from "vitest";
import { CLOSE, sameWords, sharedWords } from "../src/core/repeats.js";
import { REAL_STEPS } from "../src/demo/gitlab-outage.js";
import { STEPS } from "../src/demo/scenario.js";
import { LocalHost } from "../src/host/client.js";
import { Host } from "../src/host/host.js";
import { act, alice, bob, openGraph, tempDir } from "./helpers.js";

type Row = Record<string, any>;
const POOL = "The orders database pool is limited to 50 connections";
const running: Host[] = [];
afterAll(() => running.forEach((h) => h.stop()));

async function host() {
  const h = await Host.start({ dataDir: tempDir(), graph: "repeats", user: "alice" });
  running.push(h);
  const local = await LocalHost.connect(h.socket);
  return (tool: string, args: Record<string, unknown> = {}) => local.request<Row>("call", { tool, args });
}

describe("claims that repeat another", () => {
  it("records the repeat, names the claim it repeats and suggests the link", async () => {
    const call = await host();
    const first = await call("add_claim", { text: POOL });
    expect(first).not.toHaveProperty("repeats");
    expect(first).not.toHaveProperty("note");

    const again = await call("add_claim", { text: "the ORDERS database pool is limited to 50 connections!" });
    expect(again.repeats).toEqual([{ id: first.id, text: POOL, recorded_by: "alice", recorded_at: expect.any(String), match: "same" }]);
    expect(again.note).toContain(`from ${again.id}, relation SUPPORTS, to ${first.id}`);
    expect(((await call("beliefs")) as unknown as Row[]).map((r) => r.id).sort()).toEqual([first.id, again.id].sort());

    // The suggestion works as given.
    await call("link", { from: again.id, relation: "SUPPORTS", to: first.id });
  });

  it("asks for a look at a close claim, which may correct or contradict", async () => {
    const call = await host();
    const first = await call("add_claim", { text: POOL });
    const other = await call("add_claim", { text: "The orders database pool is not limited to 50 connections" });
    expect(other.repeats).toEqual([expect.objectContaining({ id: first.id, match: "close" })]);
    expect(other.note).toContain(POOL);
    expect(other.note).toContain("CONTRADICTS");
  });

  it("says nothing about questions, unrelated claims or a claim it already links to", async () => {
    const call = await host();
    const first = await call("add_claim", { text: POOL });
    expect(await call("add_claim", { text: "The billing service moves to Postgres in March" })).not.toHaveProperty("repeats");
    expect(await call("ask_question", { text: POOL })).not.toHaveProperty("repeats");
    expect(await call("add_claim", { text: POOL, supports: [first.id] })).not.toHaveProperty("repeats");
  });

  it("compares with current claims only, whoever made them, the same one first", async () => {
    const g = await openGraph();
    const old = (await act(g, "add_claim", { text: POOL }, alice)) as Row;
    const gone = (await act(g, "add_claim", { text: POOL }, alice)) as Row;
    await act(g, "withdraw", { id: gone.id }, alice);
    const newer = (await act(g, "add_claim", { text: "The orders database pool is limited to 80 connections", replaces: [old.id] }, bob)) as Row;
    const same = (await act(g, "add_claim", { text: POOL }, bob)) as Row;
    const mine = (await act(g, "add_claim", { text: POOL }, alice)) as Row;
    expect((await g.repeatsOf(mine.id)).map((r) => [r.id, r.match, r.recorded_by])).toEqual([
      [same.id, "same", "bob"],
      [newer.id, "close", "bob"],
    ]);
  });

  it("treats the same words about another period as close, not the same", async () => {
    const g = await openGraph();
    const text = "The office kitchen is closed for cleaning";
    await act(g, "add_claim", { text, about_from: "2026-11-02", about_to: "2026-11-02" }, alice);
    const next = (await act(g, "add_claim", { text, about_from: "2026-11-09", about_to: "2026-11-09" }, alice)) as Row;
    const again = (await act(g, "add_claim", { text, about_from: "2026-11-09", about_to: "2026-11-09" }, bob)) as Row;
    expect((await g.repeatsOf(next.id)).filter((r) => r.id !== again.id).map((r) => r.match)).toEqual(["close"]);
    expect((await g.repeatsOf(again.id)).map((r) => r.match)).toEqual(["same", "close"]);
  });

  it("finds a repeat in a language without spaces, and a very short one", async () => {
    const g = await openGraph();
    for (const text of ["データベースの接続上限は五十です", "It is"]) {
      const first = (await act(g, "add_claim", { text }, alice)) as Row;
      const again = (await act(g, "add_claim", { text: `${text}。` }, bob)) as Row;
      expect(await g.repeatsOf(again.id)).toEqual([expect.objectContaining({ id: first.id, match: "same" })]);
    }
  });

  it("keeps 'is' and 'is not' apart", () => {
    expect(sameWords("The API is safe to retry", "the api is safe, to retry")).toBe(true);
    expect(sameWords("The API is safe to retry", "The API is not safe to retry")).toBe(false);
  });

  it("stays quiet on real stories, where claims on one topic share many words", () => {
    let close = 0;
    for (const steps of [STEPS, REAL_STEPS]) {
      const texts = steps.filter((s) => s.tool === "add_claim").map((s) => String(s.args.text));
      texts.forEach((a, i) => texts.slice(0, i).forEach((b) => (close += Number(sharedWords(a, b) >= CLOSE))));
    }
    expect(close).toBeLessThanOrEqual(1);
  });
});
