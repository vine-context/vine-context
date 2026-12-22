// How this machine's copy of a context reaches the other members: the
// signalling relays, the link to each member (direct or relayed), the STUN and
// TURN servers, and what is still waiting to be sent. It is the Connection
// section of the Contexts view's Settings tab, which is where the `console`
// view opens. People, roles and join codes are on that view's People tab.

import { Alert } from "@squonkstack/ui/alert";
import { Badge } from "@squonkstack/ui/badge";
import { Button } from "@squonkstack/ui/button";
import { Code } from "@squonkstack/ui/code";
import { HStack } from "@squonkstack/ui/hstack";
import { Text } from "@squonkstack/ui/text";
import { VStack } from "@squonkstack/ui/vstack";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { usePoll, type Bridge } from "../bridge";

/** What `sharing` (action `status`) and the `console` view answer with: the parts shown here. */
export interface ConnectionState {
  sharing: boolean;
  links?: { name: string; fingerprint: string; state: string; since: string; route?: "direct" | "relayed" }[];
  unreachable?: { name: string }[];
  ice?: { stun: string[]; turn: string | null; source: "default" | "setting" | "env"; problem?: string };
  /** Empty while this machine isn't at the relays (then `greeting` says who is). */
  relays?: Record<string, string>;
  greeting?: Greeting;
  log?: { changes: number; held: number; refused: number };
  you?: { name: string; fingerprint: string; name_from?: "VINE_USER" | "chosen" | "git" | "os" | "login" | "generated" };
}

/** Who stays at the relays for members who arrive (src/p2p/greeters.ts), by name. */
export interface Greeting {
  /** This machine is at the relays now. */
  listening: boolean;
  greeter: boolean;
  greeters: string[];
  volunteers: string[];
  /** This machine is put forward. */
  volunteer: boolean;
  can_volunteer: boolean;
}

const POLL_MS = 2500;
const NAME_FROM: Record<string, string> = {
  git: "from git's user.name",
  os: "from your computer account",
  login: "your login name: set your own on the People tab",
  generated: "made up: set your own on the People tab",
  VINE_USER: "set by VINE_USER",
  chosen: "chosen by you",
};
const ICE_FROM = { default: "the defaults", setting: "your setting", env: "the environment" } as const;

/** Whether an answer is a connection state: the `console` view opens with one. */
export const isConnection = (v: unknown): v is ConnectionState => !!v && typeof v === "object" && "relays" in v && "sharing" in v;

/** A relay as a person reads it: its host. */
export const relayHost = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

const sentenceList = (names: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(names);

const Row = ({ name, children }: { name: string; children: ReactNode }) => (
  <VStack gap="xxs">
    <Text weight="bold">{name}</Text>
    {children}
  </VStack>
);

export function Connection({ b, context, initial }: { b: Bridge; context?: string; initial?: ConnectionState }) {
  const [state, setState] = useState<ConnectionState | undefined>(initial);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (initial) setState(initial);
  }, [initial]);

  const refresh = useCallback(async () => {
    // Where the host doesn't pass tool calls on, this shows what it was opened with.
    if (!b.canCall) return;
    try {
      setState(await b.call<ConnectionState>("sharing", { action: "status", ...(context ? { context } : {}) }));
      setError(undefined);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [b, context]);
  usePoll(() => void refresh(), POLL_MS, [refresh]);

  if (!state) return error ? <Alert tone="error">{error}</Alert> : <Text tone="muted">Loading…</Text>;

  const volunteer = async (on: boolean) => {
    try {
      await b.call("sharing", { action: on ? "volunteer" : "stand_down", ...(context ? { context } : {}) });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const g = state.greeting;
  const relays = Object.entries(state.relays ?? {});
  const up = relays.filter(([, s]) => s === "open").length;
  const links = state.links ?? [];
  const unreachable = state.unreachable ?? [];
  const ice = state.ice;
  const log = state.log;

  return (
    <VStack gap="md">
      <Row name="Signalling relays">
        {!state.sharing ? (
          <Text tone="muted">Not in use while this context is offline.</Text>
        ) : g && !g.listening ? (
          <Text tone="muted">Not connected, and no need to be: this machine is linked to other members, and the greeters below are at the relays for anyone who arrives.</Text>
        ) : relays.length === 0 ? (
          <Text tone="muted">None set.</Text>
        ) : (
          <>
            <Text tone="muted">
              {up} of {relays.length} connected. Members find each other through these; your items never pass through them.
              {up === 0 ? " None are reachable: other members can't find you until one is." : ""}
            </Text>
            <HStack gap="sm" wrap>
              {relays.map(([url, s]) => (
                <Badge key={url} variant="dot" tone={s === "open" ? "success" : "warning"}>
                  {relayHost(url)}
                  {s === "open" ? "" : ` (${s})`}
                </Badge>
              ))}
            </HStack>
          </>
        )}
      </Row>
      {g && state.sharing && (
        <Row name="Greeters">
          <Text tone="muted">
            {g.greeters.length ? `${sentenceList(g.greeters.map((n) => (g.volunteers.includes(n) ? `${n} (volunteer)` : n)))}. ` : ""}
            Greeters stay at the relays for members who arrive, so everyone else can leave and the relays see less of who is here.
          </Text>
          {g.can_volunteer && (
            <>
              <Text tone="muted">
                {g.volunteer
                  ? "You put this machine forward: it is picked first once it has been online for 10 minutes. The relays see its IP address for as long as it greets."
                  : "Is this machine always on? Put it forward and it is picked first, once it has been online for 10 minutes. The relays then see its IP address for as long as it greets."}
              </Text>
              {b.canCall && (
                <HStack>
                  <Button onClick={() => void volunteer(!g.volunteer)}>
                    {g.volunteer ? "Stop volunteering" : "Volunteer this machine"}
                  </Button>
                </HStack>
              )}
            </>
          )}
        </Row>
      )}
      <Row name="Links to members">
        {links.length === 0 ? (
          <Text tone="muted">{state.sharing ? "No one else is connected right now." : "None while offline."}</Text>
        ) : (
          <VStack as="ul" gap="xxs" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {links.map((l) => (
              <Text as="li" key={l.fingerprint}>
                {l.name} <Code>{l.fingerprint}</Code>{" "}
                <Text as="span" tone="muted">
                  {l.state}
                  {l.route ? ` · ${l.route === "relayed" ? "relayed through the TURN server" : "direct"}` : ""}
                </Text>
              </Text>
            ))}
          </VStack>
        )}
        {unreachable.length > 0 && <Text tone="warning">Can’t be reached from here: {unreachable.map((u) => u.name).join(", ")}.</Text>}
      </Row>
      {ice && (
        <Row name="Finding a route">
          <Text tone="muted">
            STUN (how this machine learns its public address): {ice.stun.length ? ice.stun.map((s) => s.replace(/^stuns?:/, "")).join(", ") : "none"}. From {ICE_FROM[ice.source] ?? ice.source}.
          </Text>
          <Text tone="muted">
            TURN (carries a link when two machines can’t connect directly): {ice.turn ?? "none set"}
            {ice.turn && ice.problem ? ` (not in use: ${ice.problem})` : ""}.
          </Text>
        </Row>
      )}
      {log && (
        <Row name="Your copy">
          <Text tone="muted">
            {log.changes} change{log.changes === 1 ? "" : "s"}
            {log.held ? ` · ${log.held} just written, still only on this machine` : ""}
            {log.refused ? ` · ${log.refused} refused` : ""}.
          </Text>
        </Row>
      )}
      {state.you && (
        <Row name="Your key">
          <Text tone="muted">
            {state.you.name} <Code>{state.you.fingerprint}</Code>
            {state.you.name_from && NAME_FROM[state.you.name_from] ? ` · name ${NAME_FROM[state.you.name_from]}` : ""}. Others check this fingerprint to know it’s you.
          </Text>
        </Row>
      )}
      {error && <Alert tone="error">{error}</Alert>}
    </VStack>
  );
}
