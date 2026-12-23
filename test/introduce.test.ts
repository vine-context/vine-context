// Introductions: members are linked through someone they are both linked to,
// whether or not both are at the relays.

import { afterEach, describe, expect, it } from "vitest";
import { Net, sleep, waitFor } from "./mesh.js";

let net: Net;
afterEach(() => net.stop());
const blocked = () => ({ servers: [], policy: "relay" as const });

describe("an introduction", () => {
  it("links two members who never hear each other at the relays", async () => {
    net = new Net("g-introduce");
    const [a, b, c] = ["ana", "ben", "cat"].map((x) => net.admit(x)) as [any, any, any];
    const deafTo = (key: string, sid: () => string | undefined) => (dir: string, m: any) => !(dir === "in" && (m.key === key || m.from === sid()));
    const ana = net.start(a, {}, deafTo(c.publicKey, () => (cat?.mesh as any)?.me));
    const ben = net.start(b);
    const cat = net.start(c, {}, deafTo(a.publicKey, () => (ana.mesh as any)?.me));
    await waitFor(() => net.linked(ana, cat), "ana and cat to link through ben");
    expect(net.linked(ana, ben) && net.linked(ben, cat)).toBe(true);
    // The link is one of its own: it outlives whoever introduced them.
    ben.mesh.stop();
    await sleep(300);
    ana.write("still here");
    await waitFor(() => cat.held.size === 1, "cat to get what ana writes");
  });

  it("is made again soon when the link fails on one side only", async () => {
    net = new Net("g-introduce", { pingMs: 15_000 }); // slow pings: they aren't what tells the other side
    const [a, b, c] = ["ana", "ben", "cat"].map((x) => net.admit(x)) as [any, any, any];
    const deafTo = (key: string, sid: () => string | undefined) => (dir: string, m: any) => !(dir === "in" && (m.key === key || m.from === sid()));
    const ana = net.start(a, {}, deafTo(c.publicKey, () => (cat?.mesh as any)?.me));
    const ben = net.start(b);
    const cat = net.start(c, {}, deafTo(a.publicKey, () => (ana.mesh as any)?.me));
    await waitFor(() => net.linked(ana, cat), "ana and cat to link through ben");
    const told: any[] = [];
    const onSignal = (cat.mesh as any).onSignal.bind(cat.mesh);
    (cat.mesh as any).onSignal = (m: any, r: unknown, via?: string) => (m.type === "gone" && told.push(via), onSignal(m, r, via));
    // Ana loses her end, and nothing of that travels over the connection.
    const theirs = [...(cat.mesh as any).links.values()].find((l: any) => l.key === ana.key);
    const l = [...(ana.mesh as any).links.values()].find((x: any) => x.key === cat.key);
    l.pc.close = () => undefined;
    l.ch = undefined;
    (ana.mesh as any).forget(l);
    await waitFor(() => net.linked(ana, cat) && ![...(cat.mesh as any).links.values()].includes(theirs), "a new link", 12_000);
    expect(told).toContain((ben.mesh as any).me);
  });

  it("isn't passed on in someone else's name", async () => {
    net = new Net("g-introduce");
    const [ana, ben, cat] = [net.join("ana"), net.join("ben"), net.join("cat")];
    await waitFor(() => net.linked(ana, ben) && net.linked(ben, cat) && net.linked(ana, cat), "everyone to link");
    await waitFor(() => [...(ben.mesh as any).links.values()].every((l: any) => l.beats), "ben to hear a beat from each");
    const got: any[] = [];
    const onSignal = (cat.mesh as any).onSignal.bind(cat.mesh);
    (cat.mesh as any).onSignal = (m: any, r: unknown, via?: string) => (via && got.push(m), onSignal(m, r, via));
    const sid = (p: typeof ana) => (p.mesh as any).me;
    const room = (ana.mesh as any).rooms[0].id;
    const carry = (m: object) => ana.mesh.sendTo(ben.key, { t: "carry", room, m });
    carry({ type: "hello", from: sid(ben), key: ben.key, to: sid(cat) });
    carry({ type: "hello", from: sid(ana), key: ben.key, to: sid(cat) });
    carry({ type: "other", from: sid(ana), key: ana.key, to: sid(cat) });
    carry({ type: "hello", from: sid(ana), key: ana.key, to: sid(cat) });
    await waitFor(() => got.length > 0, "the one good hello");
    await sleep(200);
    expect(got).toEqual([{ type: "hello", from: sid(ana), key: ana.key, to: sid(cat) }]);
  });

  it("gives up more and more slowly on someone who can't be connected to", async () => {
    net = new Net("g-introduce", { connectMs: 400, pingMs: 200 });
    const ana = net.join("ana");
    const ben = net.join("ben");
    await waitFor(() => net.linked(ana, ben), "the link");
    const asked = (ana.mesh as any).asked as Map<string, { tries: number; next: number }>;
    const carrier = [...(ana.mesh as any).links.values()][0];
    (ana.mesh as any).active = () => [carrier, carrier]; // with one link it would slow down less
    const cat = net.admit("cat");
    const waits: number[] = [];
    for (let i = 0; i < 4; i++) {
      const now = Date.now();
      (ana.mesh as any).ask(cat.publicKey, "sid", (ana.mesh as any).rooms[0], carrier);
      (ana.mesh as any).ask(cat.publicKey, "sid", (ana.mesh as any).rooms[0], carrier); // too soon: nothing
      waits.push(Math.round((asked.get(cat.publicKey)!.next - now) / 100));
      asked.get(cat.publicKey)!.next = 0;
    }
    expect(waits).toEqual([3, 6, 12, 24]);
  });
});

describe("someone at the relays that not everyone hears", () => {
  /** Ben is at the relays; ana is linked to ben and hears nothing there. */
  const inside = async (extra = {}) => {
    net = new Net("g-knock", { helpMs: 500, connectMs: 1500, ...extra });
    const [a, b] = [net.admit("ana"), net.admit("ben")];
    let cut = false;
    const ana = net.start(a, {}, () => !cut);
    const ben = net.start(b);
    await waitFor(() => net.linked(ana, ben), "ana and ben to link");
    cut = true;
    // What leaving the relays will do: her beats say she isn't listening there.
    const own = (ana.mesh as any).ownBeat.bind(ana.mesh);
    const { signBeat } = await import("../src/p2p/greeters.js");
    (ana.mesh as any).ownBeat = (bye: boolean) => signBeat(a, "g-knock", { ...own(bye), open: [] });
    (ana.mesh as any).beat();
    await sleep(200);
    return { ana, ben };
  };

  it("is linked to the others too when their vine is older and sends no beats", async () => {
    const { ana, ben } = await inside();
    const old = net.admit("old");
    const cat = net.start(old);
    // An older vine: no beats, and frames it doesn't know are ignored.
    const mesh = cat.mesh as any;
    const handle = mesh.handle.bind(mesh);
    mesh.beat = mesh.sendBeats = mesh.meet = () => undefined;
    mesh.handle = (l: unknown, m: any) => (["beats", "carry", "carried"].includes(m?.t) ? undefined : handle(l, m));
    await waitFor(() => net.linked(ben, cat), "ben to link with the older vine");
    await waitFor(() => net.linked(ana, cat), "ana to link with it through ben");
  });

  it("gets in through another member when the one who hears them has no room", async () => {
    const { ana, ben } = await inside();
    (ben.mesh as any).limits = { max: 1, enough: 1, spare: 0, plenty: 8 };
    const cat = net.join("cat");
    await waitFor(() => net.linked(ana, cat), "ana to link with cat");
    expect(net.linked(ben, cat)).toBe(false);
  });

  it("gets in through another member when the one who hears them can't connect", async () => {
    const { ana, ben } = await inside();
    // From here on ben can only use a TURN server, and has none.
    (ben.mesh as any).o.ice = blocked;
    const cat = net.join("cat");
    await waitFor(() => net.linked(ana, cat), "ana to link with cat");
    expect(net.linked(ben, cat)).toBe(false);
    ben.write("from ben");
    await waitFor(() => cat.held.size === 1, "ben's write to reach cat through ana");
  });
});
