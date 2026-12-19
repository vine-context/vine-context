// Settings: its own place, reached from the cog and left with Back. Nothing
// here is needed to use a context. It holds what is set once for this browser:
// the name other members see, how it reaches them (with a check that runs by
// itself), and the models Set up fetched.
import { Alert } from "@squonkstack/ui/alert";
import { Badge } from "@squonkstack/ui/badge";
import { Button } from "@squonkstack/ui/button";
import { Card } from "@squonkstack/ui/card";
import { Grid } from "@squonkstack/ui/grid";
import { Heading } from "@squonkstack/ui/heading";
import { HStack } from "@squonkstack/ui/hstack";
import { FieldRow } from "./narrow.js";
import { ArrowLeftIcon, ChatIcon, LaptopIcon, LayersIcon, NetworkIcon, RefreshIcon, UserIcon } from "@squonkstack/ui/icon";
import { Modal } from "@squonkstack/ui/modal";
import { Spinner } from "@squonkstack/ui/spinner";
import { Split } from "@squonkstack/ui/split";
import { Switch } from "@squonkstack/ui/switch";
import { Tabs } from "@squonkstack/ui/tabs";
import { Text } from "@squonkstack/ui/text";
import { TextField } from "@squonkstack/ui/text-field";
import { VStack } from "@squonkstack/ui/vstack";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AboutCard, ContextsCard } from "./Contexts.js";
import { checkConnection, readIce, saveIce, turnOf, type ConnectionCheck, type Ice, type Reach } from "./network.js";
import type { Settings } from "./settings.js";
import { Setup } from "./Setup.js";
import type { Row, Vine } from "./vine.js";

/** The name other members see, and the way to change it. One name for every context in this browser. */
export function NameForm({ vine, name, onSaved, onCancel, first }: { vine: Vine; name: string; /** `whole`: every open context took it. */ onSaved(name: string, whole: boolean): void; /** In a dialog: a way out beside Save. */ onCancel?(): void; /** Asked on a first visit: the name offered can be kept as it is. */ first?: boolean }) {
  const [draft, setDraft] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const save = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    vine
      .ask<Row>("set_name", { name: draft })
      .then((r) => {
        // Saved for every context; one where someone else already has the name keeps the old one there.
        const failed = (r.failed as { context: string; error: string }[] | undefined) ?? [];
        if (failed.length) setError(failed.map((f) => `${f.context}: ${f.error}`).join(" "));
        else setSaved(true);
        onSaved(String(r.name), failed.length === 0);
      })
      .catch((err) => setError(String(err?.message ?? err)))
      .finally(() => setBusy(false));
  };
  return (
    <form onSubmit={save}>
      <VStack gap="sm">
        <Text tone="secondary">
          {first
            ? "Others see it beside what you record. Keep this one or type your own; you can change it later."
            : "What others see beside what you record, in every context in this browser."}
        </Text>
        {/* In a dialog the field takes the full width, with the buttons under it. */}
        <FieldRow stack={Boolean(onCancel || first)}>
          <TextField label="Name" value={draft} onChange={(e) => (setDraft(e.target.value), setSaved(false))} error={error} fullWidth autoComplete="name" autoFocus={Boolean(onCancel || first)} />
          {onCancel && (
            <Button variant="ghost" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button type="submit" variant="primary" pending={busy} disabled={busy || !draft.trim() || (!first && draft.trim() === name)}>
            {first ? "Continue" : "Save"}
          </Button>
        </FieldRow>
        {saved && <Text tone="success">Saved.</Text>}
      </VStack>
    </form>
  );
}

export function NameCard(p: { vine: Vine; name: string; onSaved(name: string): void }) {
  return (
    <Card variant="outlined">
      <VStack gap="sm">
        <Heading level={4} as="h2">Your name</Heading>
        <NameForm {...p} />
      </VStack>
    </Card>
  );
}

/** Changing your name from wherever it is shown: the pencil beside it opens this. */
export function NameDialog({ open, onClose, vine, name, onSaved }: { open: boolean; onClose(): void; vine: Vine; name: string; onSaved(name: string): void }) {
  return (
    <Modal className="vine-modal" open={open} onClose={onClose} title="Your name" size="sm">
      {/* Made again each time it opens, so it starts from the name in use. */}
      {open && <NameForm vine={vine} name={name} onCancel={onClose} onSaved={(n, whole) => (whole && onClose(), onSaved(n))} />}
    </Modal>
  );
}

/** A first visit: the name others will see, asked for before anything else, with a random one offered. It can't be dismissed, only answered. */
export function FirstNameDialog({ open, vine, name, onSaved }: { open: boolean; vine: Vine; name: string; onSaved(name: string): void }) {
  return (
    <Modal className="vine-modal" open={open} title="What should people call you?" size="sm" closeOnBackdrop={false}>
      {open && <NameForm vine={vine} name={name} first onSaved={onSaved} />}
    </Modal>
  );
}

function ReachRow({ label, reach, checking, missing }: { label: string; reach?: Reach; checking: boolean; missing?: string }) {
  return (
    <Split align="center">
      <Text>{label}</Text>
      {checking ? (
        <HStack gap="xs" align="center">
          <Spinner label="Checking" />
          <Text tone="muted">Checking</Text>
        </HStack>
      ) : !reach ? (
        <Badge tone="neutral" variant="dot">
          {missing ?? "Not checked"}
        </Badge>
      ) : (
        <Badge tone={reach.ok ? "success" : "warning"} variant="dot">
          {reach.ok ? `Reachable, ${reach.ms} ms` : "No answer"}
        </Badge>
      )}
    </Split>
  );
}

/** How this browser reaches other members, with a check that runs when the card opens and after each change. */
function ConnectionCard() {
  const [ice, setIce] = useState<Ice | undefined>(() => readIce());
  const turn = turnOf(ice);
  const [host, setHost] = useState(turn?.hostname ?? "");
  const [port, setPort] = useState(String(turn?.port ?? 3478));
  const [username, setUsername] = useState(turn?.username ?? "");
  const [password, setPassword] = useState(turn?.password ?? "");
  const [tls, setTls] = useState(turn?.relayType === "TurnTls");
  const [relayOnly, setRelayOnly] = useState(ice?.policy === "relay");
  const [check, setCheck] = useState<ConnectionCheck>();
  const [checking, setChecking] = useState(false);
  const [changed, setChanged] = useState(false);

  const run = useCallback((what: Ice | undefined) => {
    setChecking(true);
    void checkConnection(what)
      .then(setCheck)
      .finally(() => setChecking(false));
  }, []);
  // Once, when the card opens: the person shouldn't have to ask whether it works.
  useEffect(() => run(readIce()), [run]);

  const portNumber = Number(port);
  // A browser won't use a relay without a name and a password.
  const valid = host.trim() !== "" && Number.isInteger(portNumber) && portNumber > 0 && portNumber < 65536 && username !== "" && password !== "";
  const save = (e: FormEvent) => {
    e.preventDefault();
    const next = saveIce({ hostname: host.trim(), port: portNumber, ...(username ? { username } : {}), ...(password ? { password } : {}), relayType: tls ? "TurnTls" : "TurnUdp" }, relayOnly);
    setIce(next);
    setChanged(true);
    run(next);
  };
  const remove = () => {
    setIce(saveIce(undefined, false));
    setHost("");
    setUsername("");
    setPassword("");
    setRelayOnly(false);
    setChanged(true);
    run(undefined);
  };

  return (
    <Card variant="outlined">
      <VStack gap="md">
        <VStack gap="xs">
          <HStack gap="sm" align="center" justify="between" wrap>
            <Heading level={4} as="h2">Connection</Heading>
            <Button variant="ghost" disabled={checking} onClick={() => run(ice)}>
              <RefreshIcon /> Check again
            </Button>
          </HStack>
          <Text tone="secondary">
            Members' browsers and terminals link straight to each other. Most people need nothing here. Where a network blocks direct links, a relay (a TURN server) passes the traffic along. It sees only
            encrypted data.
          </Text>
        </VStack>
        <VStack gap="xs">
          <ReachRow label="Finding this browser's address" reach={check?.address} checking={checking} />
          <ReachRow label="Relay" reach={check?.relay} checking={checking && Boolean(turn)} missing="None set" />
        </VStack>
        {check && !checking && !check.address.ok && !check.relay && (
          <Alert tone="warning" variant="tinted">
            Nothing answered. This network may block the lookups a direct link needs. A relay usually gets through.
          </Alert>
        )}
        {check?.strict && !checking && !check.relay?.ok && (
          <Alert tone="warning" variant="tinted" title="This network needs a relay to reach most members">
            It gives this browser a different public address for each place it talks to, so the address other members are told isn't one they can reach. Direct links will only work with members on the
            same local network. A relay reaches the rest, and only one side of a link needs one.
          </Alert>
        )}
        {check?.strict && !checking && check.relay?.ok && <Text tone="muted">This network blocks most direct links, so links to members elsewhere go through the relay.</Text>}
        {check?.relay && !checking && !check.relay.ok && (
          <Alert tone="warning" variant="tinted">
            The relay didn't answer. Check its address, port, username and password.
          </Alert>
        )}
        <form onSubmit={save}>
          <VStack gap="sm">
            <Heading level={3}>Relay</Heading>
            <Grid columns="minmax(0, 1fr) 7rem" gap="sm">
              <TextField label="Server" placeholder="turn.example.org" helperText="Leave empty unless a join fails behind a strict network." value={host} onChange={(e) => setHost(e.target.value)} fullWidth autoComplete="off" />
              <TextField label="Port" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} fullWidth autoComplete="off" />
            </Grid>
            <Grid columns={2} gap="sm">
              <TextField label="Username" value={username} onChange={(e) => setUsername(e.target.value)} fullWidth autoComplete="off" />
              <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} fullWidth autoComplete="off" />
            </Grid>
            <Switch label="Reach the relay over TLS" helperText="For a relay that listens on a secure port, usually 5349 or 443." checked={tls} onChange={setTls} />
            <Switch label="Always use the relay" helperText="Never link directly. Slower; mostly for testing the relay." checked={relayOnly} onChange={setRelayOnly} />
            <Text tone="muted">The name and password are kept in this browser and sent only to the relay.</Text>
            <HStack gap="sm" justify="end">
              {turn && (
                <Button variant="ghost" onClick={remove}>
                  Remove the relay
                </Button>
              )}
              <Button type="submit" variant="primary" disabled={!valid}>
                Save and check
              </Button>
            </HStack>
          </VStack>
        </form>
        {changed && (
          <Alert tone="info" variant="tinted">
            <VStack gap="xs">
              <Text>Saved. Existing links keep the old setting until you reload the page.</Text>
              <HStack>
                <Button variant="secondary" onClick={() => location.reload()}>
                  Reload now
                </Button>
              </HStack>
            </VStack>
          </Alert>
        )}
      </VStack>
    </Card>
  );
}

export function SettingsArea({
  vine,
  settings,
  booted,
  backTo,
  tab = "you",
  contexts,
  context,
  locked,
  onOpen,
  onDeleted,
  about,
  onBack,
  onSettings,
  onName,
}: {
  vine: Vine;
  settings: Settings;
  booted: Row;
  backTo: string;
  /** The tab Settings opens at. */
  tab?: string;
  contexts: string[];
  context?: string;
  locked?: boolean;
  onOpen(name: string): void;
  onDeleted(name: string, left: string[]): void;
  /** The context on screen's description, whether you may change it, and what to do once it has changed. */
  about?: { description?: string | null; admin: boolean; onChanged(): void };
  onBack(): void;
  onSettings(s: Settings): void;
  onName(name: string): void;
}) {
  return (
    <VStack gap="lg">
      <VStack gap="sm">
        <HStack>
          <Button variant="ghost" onClick={onBack}>
            <ArrowLeftIcon /> Back to {backTo}
          </Button>
        </HStack>
        <Heading level={1}>Settings</Heading>
        <Text tone="secondary">Everything here stays in this browser.</Text>
      </VStack>
      <Tabs
        listLabel="Settings"
        lazy
        defaultValue={tab}
        items={[
          { value: "you", label: "You", icon: <UserIcon />, content: <NameCard vine={vine} name={String(booted.name ?? "")} onSaved={onName} /> },
          { value: "contexts", label: "Contexts", icon: <LayersIcon />, content: (
              <VStack gap="lg">
                {context && about && <AboutCard vine={vine} context={context} {...about} />}
                <ContextsCard vine={vine} contexts={contexts} current={context} locked={locked} onOpen={onOpen} onDeleted={onDeleted} />
              </VStack>
            ),
          },
          { value: "connection", label: "Connection", icon: <NetworkIcon />, content: <ConnectionCard /> },
          { value: "models", label: "Search and chat", icon: <ChatIcon />, content: <Setup vine={vine} settings={settings} onDone={onSettings} mode="settings" /> },
          {
            value: "browser",
            label: "This browser",
            icon: <LaptopIcon />,
            content: (
      <Card variant="outlined">
              <VStack gap="xs">
                <Heading level={4} as="h2">This browser</Heading>
                <Split>
                  <Text>Your key</Text>
                  <Text tone="secondary">{String(booted.fingerprint ?? "")}</Text>
                </Split>
                <Split>
                  <Text>Vine Context</Text>
                  <Text tone="secondary">{String(booted.version ?? "")}</Text>
                </Split>
                <Text tone="muted">Others can compare this key with the one beside your name to check it's you.</Text>
              </VStack>
            </Card>
            ),
          },
        ]}
      />
    </VStack>
  );
}
