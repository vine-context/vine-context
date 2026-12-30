// Leaving the relays: two members stay to greet whoever arrives, and the rest
// go, coming back whenever they are needed.

import { afterEach, describe, expect, it } from "vitest";
import { groupLink } from "../src/p2p/mesh.js";
import { Net, sleep, waitFor, type Peer } from "./mesh.js";

let net: Net;
afterEach(() => net.stop());
const TIMES = { beatMs: 300, helloMs: 300, pingMs: 300, calmMs: 600, settleMs: 0, helpMs: 500 };
const names = ["ana", "ben", "cat", "dan", "eve", "fay"];
const all = (ps: Peer[]) => ps.every((a) => ps.every((b) => a === b || net.linked(a, b)));
const there = (ps: Peer[]) => ps.filter((p) => p.onRelay());
const away = (ps: Peer[]) => ps.filter((p) => !p.onRelay());

/** `n` members, all linked, of whom only two are still at the relays. */
async function settled(n: number, extra: (name: string) => object = () => ({}), timing = {}): Promise<Peer[]> {
  net = new Net("g-relays", { ...TIMES, ...timing });
  const ps = names.slice(0, n).map((x) => net.join(x, extra(x)));
  await waitFor(() => all(ps), "everyone to link");
  await waitFor(() => there(ps).length === 2, "all but two to leave the relays");
  return ps;
}

describe("at the relays", () => {
  it("only two stay, everyone names the same two, and writes still reach everyone", async () => {
    const ps = await settled(5);
    const greeters = there(ps).map((p) => p.key).sort();
    for (const p of ps) expect([...p.mesh.greeting().greeters].sort()).toEqual(greeters);
    expect(all(ps)).toBe(true);
    ps[0]!.write("one");
    away(ps)[0]!.write("two");
    await waitFor(() => ps.every((p) => p.held.size === 2), "both writes to reach everyone");
    // Those who left send nothing there.
    const before = away(ps).map((p) => p.relayed.out.length);
    await sleep(1000);
    expect(away(ps).map((p) => p.relayed.out.length)).toEqual(before);
    expect(there(ps)).toHaveLength(2);
  });

  it("two members both stay", async () => {
    net = new Net("g-relays", TIMES);
    const ps = [net.join("ana"), net.join("ben")];
    await waitFor(() => all(ps), "the link");
    await sleep(2000);
    expect(there(ps)).toHaveLength(2);
  });

  it("someone arriving is linked to everyone, and then only two are there again", async () => {
    const ps = await settled(4);
    const eve = net.join("eve");
    await waitFor(() => all([...ps, eve]), "eve to be linked to everyone");
    await waitFor(() => there([...ps, eve]).length === 2, "two at the relays");
  });

  it("the next in line steps up when a greeter goes, and when both do", async () => {
    const ps = await settled(5);
    there(ps)[0]!.mesh.stop();
    let left = ps.filter((p) => !(p.mesh as any).stopped);
    await waitFor(() => there(left).length === 2, "one to step up");
    for (const g of there(left)) g.mesh.stop();
    left = left.filter((p) => !(p.mesh as any).stopped);
    await waitFor(() => there(left).length === 2, "two to step up");
    const fay = net.join("fay");
    await waitFor(() => all([...left, fay]), "fay to get in");
  });

  it("a machine with no links left goes back at once", async () => {
    const ps = await settled(4);
    const [p] = away(ps) as [Peer];
    for (const l of [...(p.mesh as any).links.values()]) (p.mesh as any).close(l, "test");
    expect(p.onRelay()).toBe(true);
    await waitFor(() => all(ps), "it to be linked again");
  });

  it("a machine back from sleep goes back at once", async () => {
    const ps = await settled(4);
    const [p] = away(ps) as [Peer];
    (p.mesh as any).lastTick -= 60_000;
    await waitFor(() => p.onRelay(), "it to listen", 1000);
  });

  it("a machine told to stay does, and isn't in the others' way", async () => {
    net = new Net("g-relays", TIMES);
    const ps = names.slice(0, 5).map((x) => net.join(x, { greeters: x !== "eve" }));
    await waitFor(() => all(ps), "everyone to link");
    const eve = ps[4]!;
    await waitFor(() => there(ps).every((p) => p === eve || p.mesh.greeting().greeter), "the others to leave");
    await sleep(1000);
    expect(eve.onRelay()).toBe(true);
    expect(away(ps).length).toBeGreaterThanOrEqual(2);
  });

  it("a group that splits joins up again, with nothing lost", async () => {
    net = new Net("g-relays", TIMES);
    // Two sides whose messages and frames don't cross while `split`.
    let split = true;
    const side = new Map<string, number>();
    const ids = names.map((x, i) => {
      const id = net.admit(x);
      side.set(id.publicKey, i % 2);
      return id;
    });
    const sid = (from: string) => net.peers.find((p) => (p.mesh as any)?.me === from)?.key;
    const ps = ids.map((id) => net.start(id, {}, (dir, m) => dir === "out" || !split || side.get(m.key ?? sid(m.from)) === side.get(id.publicKey)));
    const halves = [0, 1].map((h) => ps.filter((p) => side.get(p.key) === h));
    await waitFor(() => halves.every((h) => all(h) && there(h).length === 2), "each half to pick its own two");
    halves[0]![0]!.write("from one side");
    halves[1]![0]!.write("from the other");
    await sleep(500);
    expect(ps.every((p) => p.held.size === 1)).toBe(true);
    split = false;
    await waitFor(() => all(ps), "the halves to link");
    await waitFor(() => ps.every((p) => p.held.size === 2), "both writes everywhere");
    await waitFor(() => there(ps).length === 2, "two at the relays in all");
  });
});

describe("a group with more members than one machine links to", () => {
  it("still lets in whoever arrives, and everything reaches everyone", async () => {
    // As 30 links would be to a group of 50 or so.
    net = new Net("g-relays", { ...TIMES, limits: { max: 5, enough: 3, spare: 1, plenty: 2 } });
    const ps: Peer[] = [];
    for (let i = 0; i < 10; i++) {
      ps.push(net.join(`m${i}`));
      const p = ps.at(-1)!;
      if (i) await waitFor(() => p.mesh.online().some((l) => l.state === "active"), `member ${i} to get in`);
    }
    await waitFor(() => ps.every((p) => p.mesh.present().length === 9), "everyone to know who is online");
    ps[0]!.write("one");
    ps[9]!.write("two");
    await waitFor(() => ps.every((p) => p.held.size === 2), "both writes to reach everyone");
    await waitFor(() => there(ps).length <= 3, "the rest to leave the relays");
    const late = net.join("late");
    await waitFor(() => late.held.size === 2, "someone late to get in and catch up");
    expect(Math.max(...ps.map((p) => p.mesh.online().length))).toBeLessThanOrEqual(5);
  }, 60_000);

  it("keeps places free at the greeters, however long nobody needs them", async () => {
    net = new Net("g-relays", { ...TIMES, limits: { max: 5, enough: 3, spare: 1, plenty: 2 } });
    const ps: Peer[] = [];
    for (let i = 0; i < 10; i++) {
      ps.push(net.join(`m${i}`));
      const p = ps.at(-1)!;
      if (i) await waitFor(() => p.mesh.online().some((l) => l.state === "active"), `member ${i} to get in`);
    }
    // Links being set up take a place too: two full machines must not hold one for each other.
    const free = () => there(ps).length >= 2 && there(ps).every((p) => p.mesh.online().length <= 4);
    await waitFor(() => ps.every((p) => p.mesh.present().length === 9) && there(ps).length === 2 && free(), "the greeters to have a place free");
    let taken = 0;
    for (let i = 0; i < 60; i++) {
      if (!free()) taken++;
      await sleep(50);
    }
    expect(taken).toBeLessThan(10);
  }, 60_000);
});

describe("who is counted on to greet", () => {
  it("volunteers, when they are online for a while", async () => {
    const ps = await settled(5, (x) => ({ volunteer: () => x === "dan" || x === "eve" }));
    await waitFor(() => ps[3]!.onRelay() && ps[4]!.onRelay() && there(ps).length === 2, "dan and eve to greet");
    expect(ps[0]!.mesh.greeting().volunteers.sort()).toEqual([ps[3]!.key, ps[4]!.key].sort());
    // One goes: the other stays, with whoever is next.
    ps[4]!.mesh.stop();
    const left = ps.slice(0, 4);
    await waitFor(() => there(left).length === 2 && ps[3]!.onRelay(), "someone to join dan");
  });

  it("someone who volunteers later takes over", async () => {
    let up = false;
    const ps = await settled(4, () => ({}));
    const p = away(ps)[0]!;
    (p.mesh as any).o.volunteer = () => up;
    up = true;
    p.mesh.volunteered();
    expect(p.onRelay()).toBe(true);
    await waitFor(() => there(ps).length === 2, "one of the others to leave");
    expect(p.onRelay()).toBe(true);
  });

  it("not a greeter who hears nothing through the relays", async () => {
    net = new Net("g-relays", TIMES);
    let deaf = false;
    const deafened = new Set<string>();
    const ids = names.slice(0, 5).map((x) => net.admit(x));
    const ps = ids.map((id) => net.start(id, {}, () => !(deaf && deafened.has(id.publicKey))));
    await waitFor(() => all(ps) && there(ps).length === 2, "two at the relays");
    const before = there(ps);
    for (const p of before) deafened.add(p.key);
    deaf = true; // their relays still take connections, and pass nothing on
    await waitFor(() => there(ps).filter((p) => !before.includes(p)).length === 2, "the next two to step up");
    const fay = net.join("fay");
    await waitFor(() => all([...ps, fay]), "fay to get in");
  });

  it("nor one whose relays this machine doesn't use", async () => {
    // Everyone's relays are named; ana's are her own.
    net = new Net("g-relays", TIMES);
    const ps = names.slice(0, 4).map((x) => net.join(x));
    for (const p of ps) (p.mesh as any).relays = p.name === "ana" ? ["hers"] : ["theirs"];
    await waitFor(() => all(ps), "everyone to link");
    await sleep(2500);
    const ana = ps[0]!;
    expect(ana.onRelay()).toBe(true);
  });
});

describe("the rooms of earlier secrets", () => {
  it("are kept by two who hold that secret, though someone newer greets in the new room", async () => {
    const before = groupLink("g-relays", Buffer.alloc(32, 9));
    const now = groupLink("g-relays", Buffer.alloc(32, 5), true);
    net = new Net("g-relays", TIMES);
    const away1 = net.admit("zed"); // offline throughout the change
    const old = names.slice(0, 4).map((x) => net.join(x));
    await waitFor(() => all(old) && there(old).length === 2, "two at the relays");
    for (const p of old) p.mesh.setGroup(now, [before]);
    // Two who joined after the change, know only the new secret, and volunteer.
    const newer = ["new1", "new2"].map((x) => net.start(net.admit(x), { group: now, volunteer: () => true }));
    const ps = [...old, ...newer];
    await waitFor(() => all(ps), "everyone to link");
    await waitFor(() => ps.filter((p) => p.onRelay(now)).length === 2 && newer.every((p) => p.onRelay(now)), "the volunteers to greet in the new room");
    await waitFor(() => ps.filter((p) => p.onRelay(before)).length === 2, "two to keep the earlier room");
    expect(newer.some((p) => p.onRelay(before))).toBe(false);
    const zed = net.start(away1);
    await waitFor(() => old.some((p) => net.linked(p, zed)), "zed to be found in the earlier room");
  });

  // Someone removed while away still holds the earlier secret, and only an admin's machine can tell them.
  for (const quiet of [false, true])
    it(`have an admin there for someone removed${quiet ? ", without a word when it is kept only for them" : ", before anyone who volunteers"}`, async () => {
      const before = groupLink("g-relays", Buffer.alloc(32, 9));
      const now = groupLink("g-relays", Buffer.alloc(32, 5), true);
      net = new Net("g-relays", TIMES);
      const gone = net.admit("zed");
      const told: string[] = [];
      const admin = net.admit("ana");
      const isAdmin = (key: string) => key === admin.publicKey;
      const farewell = (key: string) => (key === gone.publicKey ? [{ id: "removal", text: "zed was removed" } as any] : undefined);
      const ana = net.start(admin, { isAdmin, farewell, onTold: (key) => void told.push(key) });
      const rest = names.slice(1, 5).map((x) => net.join(x, { isAdmin, volunteer: () => true }));
      const ps = [ana, ...rest];
      await waitFor(() => all(ps) && there(ps).length === 2, "two at the relays");
      net.members.delete(gone.publicKey);
      ana.mesh.setGroup(now, [{ ...before, quiet }]);
      for (const p of rest) p.mesh.setGroup(now, quiet ? [] : [before]);
      const wanted = quiet ? 1 : 2;
      await waitFor(() => ps.filter((p) => p.onRelay(before)).length === wanted && ana.onRelay(before), "the admin to keep the earlier room");
      await waitFor(() => !ana.onRelay(now), "volunteers to greet in the new room");
      ana.relayed.out.length = 0;
      await sleep(800);
      if (quiet) expect(ana.relayed.out).toEqual([]);

      const zed = net.start(gone, { group: before });
      await waitFor(() => told.includes(gone.publicKey), "zed to be told");
      expect([...zed.held.keys()]).toEqual(["removal"]);
      // They were let link only for that.
      for (const p of ps) expect(p.mesh.present()).not.toContain(gone.publicKey);
    });
});
