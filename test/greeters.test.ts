// Who greets: beats, who counts as online, and the ranking every machine works out alike.

import { describe, expect, it } from "vitest";
import { loadIdentity } from "../src/core/identity.js";
import { Presence, checkBeat, rank, signBeat, type Beat } from "../src/p2p/greeters.js";
import { tempDir } from "./helpers.js";

const G = "g-greeters";
const NOW = Date.UTC(2026, 11, 23, 12);
const HOUR = 3600_000;
const SETTLE = 10 * 60_000;
const ids = Array.from({ length: 6 }, (_, i) => loadIdentity(tempDir(), `m${i}`));
const beat = (i: number, o: Partial<Beat> = {}) =>
  signBeat(ids[i]!, G, { sid: `s${i}`, at: NOW, up: NOW - HOUR, can: true, rooms: ["now"], open: [], relays: [], links: 3, tab: false, volunteer: false, bye: false, ...o });
const order = (beats: Beat[], now = NOW, room = "now") => rank(G, room, beats, SETTLE, now).map((b) => b.sid);

describe("beats", () => {
  it("only count when the member they name signed them, for this graph", () => {
    const b = beat(0);
    expect(checkBeat(G, b)).toBe(true);
    expect(checkBeat("another-graph", b)).toBe(false);
    expect(checkBeat(G, { ...b, volunteer: true })).toBe(false);
    expect(checkBeat(G, { ...b, key: ids[1]!.publicKey })).toBe(false);
    for (const junk of [null, 1, "x", {}, { ...b, rooms: "now" }, { ...b, at: "soon" }]) expect(checkBeat(G, junk)).toBe(false);
  });

  it("are news once, and a member is online until they stop coming", () => {
    const p = new Presence(G, 90_000);
    expect(p.take(beat(0), NOW)).toBe(true);
    expect(p.take(beat(0), NOW)).toBe(false);
    expect(p.take(beat(0, { at: NOW - 1 }), NOW)).toBe(false);
    expect(p.online(NOW + 90_000)).toHaveLength(1);
    expect(p.online(NOW + 90_001)).toHaveLength(0);
  });

  it("from long ago, or far ahead, are not taken", () => {
    const p = new Presence(G, 90_000);
    expect(p.take(beat(0, { at: NOW - HOUR }), NOW)).toBe(false);
    expect(p.take(beat(0, { at: NOW + HOUR }), NOW)).toBe(false);
    expect(p.take(undefined, NOW)).toBe(false);
  });

  it("say goodbye, and a lost link counts until a later beat arrives", () => {
    const p = new Presence(G, 90_000);
    p.take(beat(0), NOW);
    p.lost(ids[0]!.publicKey);
    expect(p.online(NOW)).toHaveLength(0);
    expect(p.take(beat(0, { at: NOW + 1 }), NOW)).toBe(true);
    expect(p.online(NOW)).toHaveLength(1);
    p.take(beat(0, { at: NOW + 2, bye: true }), NOW);
    expect(p.online(NOW)).toHaveLength(0);
  });
});

describe("the ranking", () => {
  it("is the same whatever order the beats are held in", () => {
    const beats = ids.map((_, i) => beat(i));
    expect(order([...beats].reverse())).toEqual(order(beats));
  });

  it("moves up the next in line when the first goes", () => {
    const beats = ids.map((_, i) => beat(i));
    const [first, ...rest] = order(beats);
    expect(order(beats.filter((b) => b.sid !== first))).toEqual(rest);
  });

  it("changes over the days", () => {
    const beats = ids.map((_, i) => beat(i));
    const firsts = new Set(Array.from({ length: 30 }, (_, d) => order(beats, NOW + d * 24 * HOUR)[0]));
    expect(firsts.size).toBeGreaterThan(2);
  });

  it("puts volunteers first and browser tabs last", () => {
    const beats = [beat(0, { tab: true }), beat(1), beat(2), beat(3, { volunteer: true }), beat(4, { volunteer: true }), beat(5, { tab: true, volunteer: true })];
    const r = order(beats);
    expect(r.slice(0, 2).sort()).toEqual(["s3", "s4"]);
    expect(r.slice(2, 4).sort()).toEqual(["s1", "s2"]);
    expect(r.slice(4).sort()).toEqual(["s0", "s5"]);
  });

  it("counts a volunteer once it has been online for a while", () => {
    const others = [beat(0), beat(1), beat(2), beat(3), beat(4)];
    const back = (ms: number) => order([...others, beat(5, { volunteer: true, up: NOW - ms })]);
    expect(back(SETTLE)[0]).toBe("s5");
    expect(back(SETTLE - 1)).toEqual(order([...others, beat(5)]));
  });

  it("puts whoever a room needs most before volunteers", () => {
    const beats = [beat(0, { volunteer: true }), beat(1), beat(2, { tab: true }), beat(3)];
    const first = (key: string) => key === ids[2]!.publicKey || key === ids[3]!.publicKey;
    expect(rank("g", "now", beats, SETTLE, NOW, first).map((b) => b.sid)).toEqual(["s3", "s2", "s0", "s1"]);
  });

  it("leaves out whoever can't reach the relays, or doesn't hold the room's secret", () => {
    const beats = [beat(0, { can: false }), beat(1, { rooms: ["now", "before"] }), beat(2)];
    expect(order(beats).sort()).toEqual(["s1", "s2"]);
    expect(order(beats, NOW, "before")).toEqual(["s1"]);
  });
});
