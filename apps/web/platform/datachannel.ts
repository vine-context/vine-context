// node-datachannel for the worker, where vine runs. A browser only offers
// WebRTC on a page, so each connection here is a stand-in: it tells the page
// what to do (rtc-page.ts does it, with rtc-direct.ts) and keeps what the page
// reports back, so vine's synchronous reads (the descriptions, the gathering
// state, whether a channel is open) are answered from what was last heard.
// The bundler points src/p2p/rtc.ts here; the rest of src/p2p is not changed.

type Sdp = { sdp: string; type: string };
type Pair = { local: { type: string }; remote: { type: string } };
export type IceServer = string | { hostname: string; port: number; username?: string; password?: string; relayType?: string };

/** What the worker tells the page. */
export type RtcCommand =
  | { rtc: "new"; pc: number; config: unknown }
  | { rtc: "channel"; pc: number; dc: number; label: string }
  | { rtc: "remote"; pc: number; sdp: string; type: string }
  | { rtc: "candidate"; pc: number; candidate: string; mid: string }
  | { rtc: "send"; dc: number; data: string }
  | { rtc: "close-channel"; dc: number }
  | { rtc: "close"; pc: number };

/** What the page tells the worker. */
export type RtcEvent =
  | { rtc: "state"; pc: number; state: string }
  | { rtc: "gathering"; pc: number; state: string; local?: Sdp }
  | { rtc: "local"; pc: number; local: Sdp }
  | { rtc: "local-candidate"; pc: number; candidate: string; mid: string }
  | { rtc: "pair"; pc: number; pair: Pair | null }
  | { rtc: "incoming"; pc: number; dc: number; label: string; open: boolean }
  | { rtc: "open"; dc: number }
  | { rtc: "message"; dc: number; data: string }
  | { rtc: "closed"; dc: number }
  | { rtc: "error"; dc: number; error: string };

const post = (m: RtcCommand) => (self as unknown as { postMessage(m: unknown): void }).postMessage(m);
const connections = new Map<number, PeerConnection>();
const channels = new Map<number, DataChannel>();
// Channels the page makes (incoming ones) count down, so the two sides never pick the same number.
let nextPc = 1;
let nextDc = 1;

/** Hands the worker a message from the page; true if it was one of these. */
export function fromPage(m: RtcEvent | { rtc?: undefined }): boolean {
  if (!m || typeof m.rtc !== "string") return false;
  if ("dc" in m && !("pc" in m)) channels.get(m.dc)?.heard(m);
  else if ("pc" in m) connections.get(m.pc)?.heard(m);
  return true;
}

export class DataChannel {
  private isOpenNow = false;
  private message: ((m: string) => void)[] = [];
  private closed: (() => void)[] = [];
  private error: ((e: string) => void)[] = [];
  private opened: (() => void)[] = [];

  constructor(
    readonly id: number,
    private label: string,
    open = false,
  ) {
    this.isOpenNow = open;
    channels.set(id, this);
  }
  heard(m: RtcEvent) {
    if (m.rtc === "open") {
      this.isOpenNow = true;
      this.opened.forEach((f) => f());
    } else if (m.rtc === "message") this.message.forEach((f) => f(m.data));
    else if (m.rtc === "closed") {
      this.isOpenNow = false;
      channels.delete(this.id);
      this.closed.forEach((f) => f());
    } else if (m.rtc === "error") this.error.forEach((f) => f(m.error));
  }
  onOpen(f: () => void) {
    if (this.isOpenNow) f();
    else this.opened.push(f);
  }
  onMessage(f: (m: string) => void) {
    this.message.push(f);
  }
  onClosed(f: () => void) {
    this.closed.push(f);
  }
  onError(f: (e: string) => void) {
    this.error.push(f);
  }
  isOpen() {
    return this.isOpenNow;
  }
  sendMessage(data: string) {
    post({ rtc: "send", dc: this.id, data });
    return true;
  }
  getLabel() {
    return this.label;
  }
  close() {
    this.isOpenNow = false;
    post({ rtc: "close-channel", dc: this.id });
  }
}

export class PeerConnection {
  readonly id = nextPc++;
  private local: Sdp | undefined;
  private remote: Sdp | undefined;
  private gathering = "new";
  private pair: Pair | null = null;
  private state: ((s: string) => void)[] = [];
  private gather: ((s: string) => void)[] = [];
  private channel: ((dc: DataChannel) => void)[] = [];
  private candidate: ((c: string, mid: string) => void)[] = [];
  private description: ((sdp: string, type: string) => void)[] = [];

  constructor(
    readonly name: string,
    config: { iceServers?: IceServer[]; iceTransportPolicy?: "all" | "relay" } = {},
  ) {
    connections.set(this.id, this);
    post({ rtc: "new", pc: this.id, config });
  }
  heard(m: RtcEvent) {
    if (m.rtc === "state") {
      if (m.state === "closed") connections.delete(this.id);
      this.state.forEach((f) => f(m.state));
    } else if (m.rtc === "gathering") {
      if (m.local) this.local = m.local;
      this.gathering = m.state;
      this.gather.forEach((f) => f(m.state));
    } else if (m.rtc === "local") {
      this.local = m.local;
      this.description.forEach((f) => f(m.local.sdp, m.local.type));
    } else if (m.rtc === "local-candidate") this.candidate.forEach((f) => f(m.candidate, m.mid));
    else if (m.rtc === "pair") this.pair = m.pair;
    else if (m.rtc === "incoming") {
      const dc = new DataChannel(m.dc, m.label, m.open);
      this.channel.forEach((f) => f(dc));
    }
  }

  createDataChannel(label: string): DataChannel {
    const dc = new DataChannel(nextDc++, label);
    post({ rtc: "channel", pc: this.id, dc: dc.id, label });
    return dc;
  }
  setRemoteDescription(sdp: string, type: string): void {
    this.remote = { sdp, type };
    post({ rtc: "remote", pc: this.id, sdp, type });
  }
  addRemoteCandidate(candidate: string, mid: string): void {
    post({ rtc: "candidate", pc: this.id, candidate, mid });
  }
  localDescription(): Sdp | null {
    return this.local ?? null;
  }
  remoteDescription(): Sdp | null {
    return this.remote ?? null;
  }
  gatheringState(): string {
    return this.gathering;
  }
  getSelectedCandidatePair(): Pair | null {
    return this.pair;
  }
  onStateChange(f: (s: string) => void) {
    this.state.push(f);
  }
  onGatheringStateChange(f: (s: string) => void) {
    this.gather.push(f);
  }
  onDataChannel(f: (dc: DataChannel) => void) {
    this.channel.push(f);
  }
  onLocalCandidate(f: (c: string, mid: string) => void) {
    this.candidate.push(f);
  }
  onLocalDescription(f: (sdp: string, type: string) => void) {
    this.description.push(f);
  }
  close() {
    connections.delete(this.id);
    post({ rtc: "close", pc: this.id });
  }
}

export default { PeerConnection, DataChannel };
