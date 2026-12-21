// The newcomer's side of a join code: reach the machine that made the code,
// prove the code's secret and this machine's key, and receive the graph (its
// id, name, group secret and whole change log). After that the newcomer has
// its own copy and meets the other members in the mesh; the code isn't needed
// again.

import { randomBytes } from "node:crypto";
import nodeDataChannel from "./rtc.js";
import type { Change } from "../core/changes.js";
import type { Identity } from "../core/identity.js";
import { updateCommand } from "../core/install-kind.js";
import { SYNC_PROTOCOL } from "../core/versions.js";
import { FramedChannel } from "./channel.js";
import { prepareIce, rtcConfig, wantsRelay, type IceSource } from "./ice.js";
import { fingerprints, gathered } from "./invites.js";
import { b64u, proof, type Link } from "./link.js";
import { bind, isOffer, reply, sessionKeys, type Sealer } from "./pq.js";
import type { SignalFactory } from "./signal.js";

interface Welcome {
  host: string;
  graph: { id: string; name: string; secret: string };
  role: string;
  changes: Change[];
}

interface JoinOptions {
  signal: SignalFactory;
  ice: IceSource;
  about?: Record<string, string | undefined>;
  /** Give up if no one answers by then. */
  timeoutMs?: number;
  log?(msg: string): void;
}

class JoinRefused extends Error {}

export async function joinWithCode(link: Link, identity: Identity, o: JoinOptions): Promise<Welcome> {
  // Minted TURN credentials (Cloudflare) are fetched first, if due.
  await prepareIce(o.ice);
  return joinNow(link, identity, o);
}

function joinNow(link: Link, identity: Identity, o: JoinOptions): Promise<Welcome> {
  const me = b64u(randomBytes(6));
  const pc = new nodeDataChannel.PeerConnection(`vine-join-${me}`, rtcConfig(o.ice));
  let answered = false;
  let offerTimer: NodeJS.Timeout | undefined;
  let settled = false;

  return new Promise<Welcome>((resolve, reject) => {
    const signaller = o.signal(link, (m) => {
      if (m?.type !== "answer" || m.to !== me || answered) return;
      answered = true;
      clearInterval(offerTimer);
      try {
        pc.setRemoteDescription(m.sdp, m.sdpType);
      } catch (e) {
        fail(new Error(`Bad answer: ${(e as Error).message}`));
      }
    });
    const finish = () => {
      settled = true;
      clearInterval(offerTimer);
      clearTimeout(deadline);
      signaller.close();
      setTimeout(() => {
        try {
          pc.close();
        } catch {
          // already closed
        }
      }, 500).unref();
    };
    const fail = (e: Error) => {
      if (settled) return;
      finish();
      reject(e);
    };
    const timeoutMs = o.timeoutMs ?? 30_000;
    const deadline = setTimeout(
      () =>
        fail(
          new Error(
            answered
              ? "Reached the person who invited you, but the connection didn't finish. Your network or theirs may block direct connections: one of you can set a TURN server (run `vine turn set`, or ask your agent to set one) and try again. On a network behind a firewall, reach it over TLS on port 443 (`vine turn set --provider cloudflare` does this), which gets through most firewalls."
              : "No answer. The person who invited you isn't online right now (their machine answers the code), or the code has expired or was cancelled. Try again later, or ask them for a new code. If you are both online, your network may be blocking direct connections: run `vine doctor`.",
          ),
        ),
      timeoutMs,
    );
    deadline.unref();
    pc.onStateChange((s) => {
      if (s === "failed") fail(new Error("Could not connect to the person who invited you. Your network or theirs blocks direct connections: one of you can set a TURN server (run `vine turn set`, or ask your agent to set one) and try again. On a network behind a firewall, reach it over TLS on port 443 (`vine turn set --provider cloudflare` does this), which gets through most firewalls."));
    });

    const ch = new FramedChannel(pc.createDataChannel("vine-join"));
    // Keys for this connection, once the challenge's key exchange is answered: the welcome must come sealed with them.
    let sealer: Sealer | undefined;
    ch.onMessage((raw: any) => {
      if (settled) return;
      let m = raw;
      if (raw?.t === "sealed") {
        if (!sealer) return fail(new Error("The connection sent sealed data before agreeing keys."));
        try {
          m = sealer.open(raw);
        } catch {
          return fail(new Error("Data from the person who invited you didn't decrypt."));
        }
      } else if (raw?.t === "welcome") return fail(new Error("The welcome came unsealed."));
      if (m?.t === "challenge") {
        if (sealer) return;
        if (m.v !== SYNC_PROTOCOL)
          return fail(
            new JoinRefused(
              typeof m.v === "number" && m.v > SYNC_PROTOCOL
                ? `The person who invited you runs a newer vine than yours. Update yours (${updateCommand()}), then use the code again.`
                : "The person who invited you runs an older vine than yours. Ask them to update it and send a new code.",
            ),
          );
        const fp = fingerprints(pc);
        if (!fp) return fail(new Error("The connection has no certificate fingerprints to sign."));
        if (!isOffer(m.kex) || typeof m.nonce !== "string") return fail(new Error("The person who invited you sent no usable key exchange."));
        let ex: ReturnType<typeof reply>;
        try {
          ex = reply(m.kex);
        } catch {
          return fail(new Error("The key exchange failed."));
        }
        const kex = bind(m.kex, ex.reply);
        sealer = sessionKeys({ secrets: [ex.dh, ex.ss], psk: link.secret, transcript: bind("join", m.nonce, me, kex), me: "newcomer", them: "desk" });
        const idText = `vine-id-v3:${m.nonce}:${me}:${fp.mine}:${fp.theirs}:${kex}`;
        ch.send({
          t: "auth",
          v: SYNC_PROTOCOL,
          proof: proof(link.secret, m.nonce, `${me}:${kex}`),
          name: identity.name,
          key: identity.publicKey,
          // Signed with both ends' DTLS fingerprints and the key exchange, so the proof only counts on this connection.
          // Twice: with the Ed25519 key that is this machine's id, and with its ML-DSA-87 key, which the graph will hold it to.
          sig: identity.sign(idText),
          pq: identity.pqPublicKey,
          pqsig: identity.signPq(idText),
          about: o.about ?? {},
          kex: ex.reply,
        });
      } else if (m?.t === "denied") {
        fail(new JoinRefused(m.reason ?? "The code was refused."));
      } else if (m?.t === "welcome") {
        if (!m.graph || typeof m.graph.id !== "string" || typeof m.graph.secret !== "string" || !Array.isArray(m.changes))
          return fail(new Error("The welcome was incomplete."));
        try {
          ch.send({ t: "thanks" });
        } catch {
          // they close anyway
        }
        finish();
        resolve({ host: String(m.host ?? ""), graph: { id: m.graph.id, name: String(m.graph.name ?? "graph"), secret: m.graph.secret }, role: String(m.role ?? ""), changes: m.changes });
      }
    });
    ch.onClose(() => fail(new Error("The connection closed before the graph arrived.")));

    void (async () => {
      const offer = await gathered(pc, { relay: wantsRelay(o.ice) });
      const msg = { type: "offer", from: me, sdp: offer.sdp, sdpType: offer.type };
      const send = async () => {
        if (answered || settled) return clearInterval(offerTimer);
        if (!(await signaller.send(msg))) o.log?.("no signalling relay accepted the offer; retrying");
      };
      await send();
      offerTimer = setInterval(() => void send(), 3000);
      offerTimer.unref();
    })().catch((e) => fail(e as Error));
  });
}
