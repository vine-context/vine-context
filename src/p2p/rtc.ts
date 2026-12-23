// WebRTC for vine's links, on werift (WebRTC written in TypeScript).
//
// This is the small part of node-datachannel's API that the mesh, invites,
// join and TURN check use, kept so that code reads as before. werift replaced
// node-datachannel because node-datachannel's prebuilt library (libjuice)
// can't reach a TURN server over TCP or TLS, which is what a network that
// blocks UDP needs. werift does all three, and has no native binary.
//
// node-datachannel negotiates by itself when a data channel is made, and reads
// descriptions synchronously; werift, like a browser, does neither. So this
// makes the offer (or the answer) itself and hands back werift's description,
// which takes in each candidate as it is found. apps/web/platform has the same
// API over the browser's RTCPeerConnection.

import { RTCPeerConnection, type RTCDataChannel } from "werift";

export type RelayType = "TurnUdp" | "TurnTcp" | "TurnTls";

/** A TURN server, as vine keeps it (src/p2p/ice.ts, src/p2p/cloudflare.ts). */
export interface IceServer {
  hostname: string;
  port: number;
  username?: string;
  password?: string;
  relayType?: RelayType;
}

export interface RtcConfig {
  /** STUN and TURN servers: "stun:host:port", "turn:user:password@host:port[?transport=tcp]", "turns:user:password@host:port", or an IceServer. */
  iceServers?: (string | IceServer)[];
  iceTransportPolicy?: "all" | "relay";
}

type WeriftServer = { urls: string; username?: string; credential?: string };

/** One server as werift takes it: the URL, and the name and password apart. */
export function toWeriftServer(s: string | IceServer): WeriftServer {
  if (typeof s === "string") {
    const m = /^(turns?):([^:@]+):([^@]+)@(.+)$/i.exec(s.trim());
    return m ? { urls: `${m[1]!.toLowerCase()}:${m[4]}`, username: decodeURIComponent(m[2]!), credential: decodeURIComponent(m[3]!) } : { urls: s.trim() };
  }
  const scheme = s.relayType === "TurnTls" ? "turns" : "turn";
  const transport = s.relayType === "TurnTcp" || s.relayType === "TurnTls" ? "?transport=tcp" : "";
  return { urls: `${scheme}:${s.hostname}:${s.port}${transport}`, username: s.username, credential: s.password };
}

/**
 * The servers as werift takes them. A TURN server set for UDP is asked over TCP
 * as well, from the start: werift only turns to TCP after about 6 s without an
 * answer, and where UDP is blocked both ends of a join would wait that out. A
 * list that already has a TCP or TLS server is left as it is.
 */
export function toWeriftServers(servers: (string | IceServer)[]): WeriftServer[] {
  const list = servers.map(toWeriftServer);
  if (list.some((s) => /^turns:|^turn:.*[?&]transport=tcp/i.test(s.urls))) return list;
  const overTcp = list.filter((s) => /^turn:/i.test(s.urls)).map((s) => ({ ...s, urls: `${s.urls.replace(/\?.*$/, "")}?transport=tcp` }));
  return [...list, ...overTcp];
}

type Sdp = { sdp: string; type: string };
type ConnectionState = "new" | "connecting" | "connected" | "disconnected" | "failed" | "closed";

export class DataChannel {
  private openHandlers: (() => void)[] = [];
  private messageHandlers: ((m: string | Buffer) => void)[] = [];
  private closedHandlers: (() => void)[] = [];
  private errorHandlers: ((e: string) => void)[] = [];
  private closedOnce = false;

  constructor(readonly dc: RTCDataChannel) {
    dc.stateChanged.subscribe((s) => {
      if (s === "open") for (const f of this.openHandlers.splice(0)) f();
      if (s === "closed") this.closedNow();
    });
    dc.onMessage.subscribe((m) => {
      for (const f of this.messageHandlers) f(m);
    });
    dc.error.subscribe((e) => {
      for (const f of this.errorHandlers) f(String(e?.message ?? e));
    });
  }

  private closedNow() {
    if (this.closedOnce) return;
    this.closedOnce = true;
    for (const f of this.closedHandlers) f();
  }

  onOpen(f: () => void): void {
    if (this.isOpen()) f();
    else this.openHandlers.push(f);
  }
  // As in node-datachannel, setting a handler replaces the one set before.
  onMessage(f: (m: string | Buffer) => void): void {
    this.messageHandlers = [f];
  }
  onClosed(f: () => void): void {
    this.closedHandlers = [f];
  }
  onError(f: (e: string) => void): void {
    this.errorHandlers = [f];
  }
  isOpen(): boolean {
    return this.dc.readyState === "open";
  }
  sendMessage(m: string): boolean {
    this.dc.send(m);
    return true;
  }
  getLabel(): string {
    return this.dc.label;
  }
  close(): void {
    this.dc.close();
  }
}

export class PeerConnection {
  readonly pc: RTCPeerConnection;
  private closed = false;
  private described = false;
  private stateHandlers: ((s: ConnectionState) => void)[] = [];
  private gatherHandlers: ((s: string) => void)[] = [];
  private channelHandlers: ((dc: DataChannel) => void)[] = [];
  private candidateHandlers: ((c: string, mid: string) => void)[] = [];
  private descriptionHandlers: ((sdp: string, type: string) => void)[] = [];

  constructor(
    readonly name: string,
    config: RtcConfig = {},
  ) {
    this.pc = new RTCPeerConnection({
      iceServers: toWeriftServers(config.iceServers ?? []),
      iceTransportPolicy: config.iceTransportPolicy ?? "all",
      // Only the servers vine was given: VINE_ICE= (empty) means none at all.
      iceUseDefaultStunServer: false,
      // Candidates come one by one and are added to the description, as with node-datachannel;
      // gathered() (src/p2p/invites.ts) decides when the description is worth sending.
      iceGatheringCompletion: "standard",
    });
    this.pc.connectionStateChange.subscribe((s) => {
      for (const f of this.stateHandlers) f(s);
    });
    this.pc.iceGatheringStateChange.subscribe((s) => {
      for (const f of this.gatherHandlers) f(s);
    });
    this.pc.onIceCandidate.subscribe((c) => {
      if (!c?.candidate) return;
      for (const f of this.candidateHandlers) f(c.candidate, c.sdpMid ?? "0");
    });
    this.pc.onDataChannel.subscribe((dc) => {
      const ch = new DataChannel(dc);
      for (const f of this.channelHandlers) f(ch);
    });
  }

  /** A failure while negotiating ends the connection, as a bad description does in node-datachannel, rather than escaping as an unhandled rejection. */
  private fail(e: unknown) {
    if (this.closed) return;
    for (const f of this.stateHandlers) f("failed");
    void e;
  }

  private async describe(make: () => Promise<{ sdp: string; type: string }>) {
    if (this.closed) return;
    const d = await make();
    if (this.closed) return;
    await this.pc.setLocalDescription(d as any);
    const local = this.localDescription();
    if (local) for (const f of this.descriptionHandlers) f(local.sdp, local.type);
  }

  createDataChannel(label: string): DataChannel {
    const dc = new DataChannel(this.pc.createDataChannel(label));
    // As node-datachannel does: the first channel starts the offer.
    if (!this.described && !this.pc.remoteDescription) {
      this.described = true;
      this.describe(() => this.pc.createOffer() as any).catch((e) => this.fail(e));
    }
    return dc;
  }

  setRemoteDescription(sdp: string, type: string): void {
    if (typeof sdp !== "string" || !/^v=0/m.test(sdp)) throw new Error("not a session description");
    if (type !== "offer" && type !== "answer") throw new Error(`unexpected description type: ${type}`);
    this.pc
      .setRemoteDescription({ sdp, type })
      .then(() => {
        if (type === "offer") {
          this.described = true;
          return this.describe(() => this.pc.createAnswer() as any);
        }
      })
      .catch((e) => this.fail(e));
  }

  addRemoteCandidate(candidate: string, mid: string): void {
    this.pc.addIceCandidate({ candidate: candidate.replace(/^a=/, ""), sdpMid: mid }).catch(() => undefined);
  }

  localDescription(): Sdp | null {
    const d = this.pc.localDescription;
    return d ? { sdp: d.sdp, type: d.type } : null;
  }
  remoteDescription(): Sdp | null {
    const d = this.pc.remoteDescription;
    return d ? { sdp: d.sdp, type: d.type } : null;
  }
  gatheringState(): string {
    return this.pc.iceGatheringState;
  }
  state(): ConnectionState {
    return this.pc.connectionState;
  }
  signalingState(): string {
    return this.pc.signalingState;
  }
  /** The two candidates the connection settled on, with their kinds ("host", "srflx", "relay"), once connected. */
  getSelectedCandidatePair(): { local: { type: string }; remote: { type: string } } | null {
    for (const t of this.pc.iceTransports) {
      const pair = t.getSelectedCandidatePair();
      if (pair) return { local: { type: String(pair.local.type) }, remote: { type: String(pair.remote.type) } };
    }
    return null;
  }

  // As in node-datachannel, setting a handler replaces the one set before.
  onStateChange(f: (s: ConnectionState) => void): void {
    this.stateHandlers = [f];
  }
  onGatheringStateChange(f: (s: string) => void): void {
    this.gatherHandlers = [f];
  }
  onDataChannel(f: (dc: DataChannel) => void): void {
    this.channelHandlers = [f];
  }
  onLocalCandidate(f: (c: string, mid: string) => void): void {
    this.candidateHandlers = [f];
  }
  onLocalDescription(f: (sdp: string, type: string) => void): void {
    this.descriptionHandlers = [f];
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.pc.close().catch(() => undefined);
  }
}

export default { PeerConnection, DataChannel };
