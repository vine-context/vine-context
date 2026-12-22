// Beats over real links: each machine knows who is online, linked to them or not.

import { afterEach, describe, expect, it } from "vitest";
import { Net, sleep, waitFor, type Peer } from "./mesh.js";

let net: Net;
afterEach(() => net.stop());

/** Ana and cat never hear each other at the relay, so only ben is linked to both. */
function chain(n: Net): [Peer, Peer, Peer] {
  const [a, b, c] = ["ana", "ben", "cat"].map((x) => n.admit(x)) as [any, any, any];
  const deafTo = (key: string) => (dir: "in" | "out", m: any) => !(dir === "in" && m.key === key);
  return [n.start(a, {}, deafTo(c.publicKey)), n.start(b), n.start(c, {}, deafTo(a.publicKey))];
}

describe("who is online", () => {
  it("includes a member this machine isn't linked to, and drops them when they stop", async () => {
    // No introductions: this is about hearing of someone, not linking to them.
    net = new Net("g-presence", { beatMs: 1000 });
    const [ana, ben, cat] = chain(net);
    for (const p of net.peers) (p.mesh as any).meet = () => undefined;
    await waitFor(() => net.linked(ana, ben) && net.linked(ben, cat), "the two links");
    await waitFor(() => ana.mesh.present().length === 2 && cat.mesh.present().length === 2, "each end to hear of the other");
    expect(ana.mesh.isOnline(cat.key)).toBe(false);
    await sleep(3500); // several beats later it still holds
    expect(ana.mesh.present()).toContain(cat.key);
    cat.mesh.stop();
    await waitFor(() => ana.mesh.present().length === 1, "ana to hear that cat has gone, from its last beat", 1000);
    expect(ana.mesh.present()).toEqual([ben.key]);
  });
});
