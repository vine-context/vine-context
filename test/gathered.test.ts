import { describe, expect, it } from "vitest";
import { gathered } from "../src/p2p/invites.js";
import { wantsRelay } from "../src/p2p/ice.js";
import { toWeriftServers } from "../src/p2p/rtc.js";

/** A stand-in for a PeerConnection whose candidates and gathering state the test drives. */
function fakePc() {
  let state = "new";
  let onState: ((s: string) => void) | undefined;
  let onCandidate: ((c: string, mid: string) => void) | undefined;
  const candidates: string[] = [];
  const pc = {
    gatheringState: () => state,
    onGatheringStateChange: (f: (s: string) => void) => void (onState = f),
    onLocalCandidate: (f: (c: string, mid: string) => void) => void (onCandidate = f),
    localDescription: () => ({ type: "offer", sdp: candidates.join("\n") }),
  };
  return {
    pc: pc as any,
    add(typ: "host" | "srflx" | "relay") {
      const c = `candidate:1 1 UDP 1 192.0.2.1 5000 typ ${typ}`;
      candidates.push(c);
      onCandidate?.(c, "0");
    },
    complete() {
      state = "complete";
      onState?.("complete");
    },
  };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const settled = (p: Promise<unknown>) => {
  let done = false;
  void p.then(() => (done = true));
  return () => done;
};

describe("waiting for a link's addresses", () => {
  it("ends when gathering completes", async () => {
    const f = fakePc();
    const p = gathered(f.pc, { quietMs: 5000, capMs: 5000 });
    f.add("host");
    f.complete();
    expect((await p).sdp).toContain("typ host");
  });

  it("ends when no new address has come for a moment, though gathering never completes", async () => {
    const f = fakePc();
    const p = gathered(f.pc, { quietMs: 40, capMs: 5000 });
    const done = settled(p);
    f.add("host");
    await sleep(20);
    f.add("srflx");
    await sleep(20);
    expect(done()).toBe(false); // the second address restarted the wait
    expect((await p).sdp).toContain("typ srflx");
  });

  it("with a TURN server set, waits for the relay address before the wait for more counts", async () => {
    const f = fakePc();
    const p = gathered(f.pc, { relay: true, relayedMs: 30, capMs: 5000 });
    const done = settled(p);
    f.add("host");
    f.add("srflx");
    await sleep(90);
    expect(done()).toBe(false);
    f.add("relay");
    expect((await p).sdp).toContain("typ relay");
  });

  it("waits only briefly for more once the relay address is in", async () => {
    const f = fakePc();
    const p = gathered(f.pc, { relay: true, quietMs: 5000, relayedMs: 60, capMs: 5000 });
    const done = settled(p);
    f.add("host");
    f.add("relay");
    await sleep(20);
    expect(done()).toBe(false);
    f.add("srflx"); // just behind it: still taken in
    const sdp = (await p).sdp;
    expect(sdp).toContain("typ relay");
    expect(sdp).toContain("typ srflx");
  }, 2000);

  it("gives up waiting at the cap and sends what it has", async () => {
    const f = fakePc();
    const p = gathered(f.pc, { relay: true, relayedMs: 30, capMs: 80 });
    f.add("host");
    const d = await p;
    expect(d.sdp).toContain("typ host");
    expect(d.sdp).not.toContain("typ relay");
  });

  it("knows a TURN server from a STUN one", () => {
    expect(wantsRelay(["stun:stun.example:3478"])).toBe(false);
    expect(wantsRelay(["stun:stun.example:3478", "turn:u:p@turn.example:3478"])).toBe(true);
    expect(wantsRelay([{ hostname: "turn.example", port: 3478, username: "u", password: "p", relayType: "TurnUdp" } as any])).toBe(true);
  });
});

describe("the servers WebRTC is given", () => {
  const stun = "stun:stun.example:3478";
  const turn = (relayType: "TurnUdp" | "TurnTcp" | "TurnTls", port = 3478) => ({ hostname: "turn.example", port, username: "u", password: "p", relayType });

  it("ask a UDP TURN server over TCP too, with the same name and password", () => {
    const overUdp = { urls: "turn:turn.example:3478", username: "u", credential: "p" };
    const overTcp = { ...overUdp, urls: "turn:turn.example:3478?transport=tcp" };
    expect(toWeriftServers([stun, turn("TurnUdp")])).toEqual([{ urls: stun }, overUdp, overTcp]);
    expect(toWeriftServers(["turn:u:p@turn.example:3478"])).toEqual([overUdp, overTcp]);
    expect(toWeriftServers(["turn:u:p@turn.example:3478?transport=udp"])[1]).toEqual(overTcp);
  });

  it("are left alone when one is already reached over TCP or TLS, or none is a TURN server", () => {
    expect(toWeriftServers([stun, turn("TurnUdp"), turn("TurnTls", 443)])).toHaveLength(3);
    expect(toWeriftServers([turn("TurnTcp")])).toHaveLength(1);
    expect(toWeriftServers([stun])).toEqual([{ urls: stun }]);
    expect(toWeriftServers([])).toEqual([]);
  });
});
