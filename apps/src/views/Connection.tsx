// How this machine's copy of a context reaches the other members: the
// signalling relays, the link to each member (direct or relayed), the STUN and
// TURN servers, and what is still waiting to be sent. It is the Connection
// section of the Contexts view's Settings tab, which is where the `console`
// view opens. People, roles and join codes are on that view's People tab.

import { Alert } from "@squonkstack/ui/alert";
import { Button } from "@squonkstack/ui/button";
import { Code } from "@squonkstack/ui/code";
import { HStack } from "@squonkstack/ui/hstack";
import { Text } from "@squonkstack/ui/text";
import { VStack } from "@squonkstack/ui/vstack";
import { useCallback, useEffect, useState } from "react";
import { copyText, usePoll, type Bridge } from "../bridge";
import { Group, Pairs, Row, RowSwitch } from "./rows";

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
const ICE_FROM = { default: "Vine's defaults", setting: "your setting", env: "VINE_ICE" } as const;

/** Whether an answer is a connection state: the `console` view opens with one. */
export const isConnection = (v: unknown): v is ConnectionState => !!v && typeof v === "object" && "relays" in v && "sharing" in v;

/** A relay as a person reads it: its host. */
export const relayHost = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

/** A command to run in a terminal, with a button that copies it. */
function Command({ children }: { children: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <HStack gap="sm" align="center" wrap>
      <Code>{children}</Code>
      <Button aria-label={`Copy: ${children}`} onClick={() => void copyText(children).then(setCopied)}>
        {copied ? "Copied" : "Copy"}
      </Button>
    </HStack>
  );
}

/** How to add or change a TURN server. It is done in a terminal, because its password must not pass through the chat. */
const TurnSteps = ({ set, env }: { set: boolean; env: boolean }) => (
  <VStack gap="sm">
    {env ? (
      <Text>Your servers come from VINE_ICE, which replaces this setting. Add the TURN server there, or remove VINE_ICE to use the commands in the guide.</Text>
    ) : (
      <>
        <Text>Run one of these in a terminal. It asks for the key or password there, so your agent never sees it.</Text>
        <VStack gap="xxs">
          <Text weight="bold">Cloudflare (free for this use)</Text>
          <Command>vine turn set --provider cloudflare</Command>
        </VStack>
        <VStack gap="xxs">
          <Text weight="bold">Your own server</Text>
          <Command>vine turn set turn.example.org --user NAME</Command>
        </VStack>
        {set && (
          <VStack gap="xxs">
            <Text weight="bold">Check it, or remove it</Text>
            <Command>vine turn test</Command>
            <Command>vine turn clear</Command>
          </VStack>
        )}
        <Text tone="muted">Works from the next connection, in every context on this machine. It only carries encrypted data.</Text>
      </>
    )}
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
  const active = links.filter((l) => l.state === "active").length;
  const unreachable = state.unreachable ?? [];
  const ice = state.ice;
  const refused = state.log?.refused ?? 0;
  const cut = state.sharing && up === 0 && (!g || g.listening);

  return (
    <VStack gap="xs">
      <Group title="Connection" id="vine-connection">
        {!state.sharing && <Row name="Not connected" help="This context is offline on this machine." />}
        {cut && <Row name="Can’t reach the relays" tone="warning" help="Others can’t find this machine until it can. Check your internet connection or firewall." />}
        {unreachable.length > 0 && (
          <Row name={`Can’t connect to ${unreachable.map((u) => u.name).join(", ")}`} tone="warning" help={active ? "Their changes still reach you through other members." : "One of your networks blocks it. A TURN server gets around that."} />
        )}
        {state.sharing && (
          <Row
            name="Linked members"
            help={links.length ? "Your machine syncs straight with theirs." : "Nobody else is connected right now."}
            value={links.length ? active : undefined}
            more={
              links.length > 0 && (
                <Pairs
                  of={links.map((l) => [l.name, l.state !== "active" ? "Connecting…" : l.route === "relayed" ? "Through the TURN server" : l.route === "direct" ? "Direct" : "Connected"])}
                />
              )
            }
          />
        )}
        {g && state.sharing && (
          <Row
            name="Greeters"
            help="They stay on the public relays to let others in. Everyone else can leave."
            value={g.greeters.join(", ") || "Nobody yet"}
          />
        )}
        {g?.can_volunteer && (
          <Row
            name="Volunteer this machine"
            help={
              g.volunteer && state.sharing && !g.greeter
                ? "You’re in line. It can start once this machine has been online for 10 minutes."
                : "Greet first, so others needn’t. Best if it’s always on. Relays see its IP address."
            }
            {...(b.canCall
              ? { control: <RowSwitch label="Volunteer this machine as a greeter" on={g.volunteer} onChange={(on) => void volunteer(on)} /> }
              : { value: g.volunteer ? "Yes" : "No" })}
          />
        )}
        {ice && (
          <Row
            name="TURN server"
            tone={ice.turn && ice.problem ? "warning" : undefined}
            help={ice.turn && ice.problem ? `Not in use: ${ice.problem}` : ice.turn ? "Carries a link when two machines can’t connect directly." : "Optional. Add one if you can’t connect to anyone."}
            value={ice.turn ?? undefined}
            moreLabel={ice.turn ? "Change" : "Set up"}
            more={<TurnSteps set={!!ice.turn} env={ice.source === "env"} />}
          />
        )}
        <Row
          name="Network details"
          help="Relays and STUN servers."
          more={
            <Pairs
              of={[
                ["Relays", !state.sharing ? "Not in use" : g && !g.listening ? "This machine has left them to the greeters" : relays.length ? `${up} of ${relays.length} connected` : "None set"],
                ...relays.map(([url, s]): [string, string] => [relayHost(url), s === "open" ? "Connected" : s]),
                ...(ice ? ([["STUN", ice.stun.map((s) => s.replace(/^stuns?:/, "")).join(", ") || "None"], ["Servers from", ICE_FROM[ice.source] ?? ice.source]] as [string, string][]) : []),
                ...(refused ? ([["Refused changes", String(refused)]] as [string, string][]) : []),
              ]}
            />
          }
        />
      </Group>
      {error && <Alert tone="error">{error}</Alert>}
    </VStack>
  );
}
