// Vine Context in a browser tab: the app. Set up on a first visit, then a
// context to start or join, then its chat, claims, questions and people.
// It uses the same components as vine's views (apps/src), in the info site's colours (theme.tsx).
// First, to catch the browser's install prompt, which fires early and once.
import "./install.js";
import { Alert } from "@squonkstack/ui/alert";
import { Badge } from "@squonkstack/ui/badge";
import { Button } from "@squonkstack/ui/button";
import { Card } from "@squonkstack/ui/card";
import { Container } from "@squonkstack/ui/container";
import { Heading } from "@squonkstack/ui/heading";
import { HStack } from "@squonkstack/ui/hstack";
import { Footer } from "@squonkstack/ui/footer";
import { Grid } from "@squonkstack/ui/grid";
import { ArrowLeftIcon, DetailPanelCloseIcon, DetailPanelOpenIcon, ExploreIcon, ExternalLinkIcon, LaptopIcon, LockIcon, MenuIcon, NetworkIcon, SidebarCloseIcon, SidebarOpenIcon, VerifiedIcon } from "@squonkstack/ui/icon";
import { Drawer } from "@squonkstack/ui/drawer";
import { ResizableHandle, ResizablePanel, ResizablePanels } from "@squonkstack/ui/resizable-panels";
import { Sidebar } from "@squonkstack/ui/sidebar";
import { IconButton } from "@squonkstack/ui/icon-button";
import { Link } from "@squonkstack/ui/link";
import { Modal } from "@squonkstack/ui/modal";
import { Spinner } from "@squonkstack/ui/spinner";
import { Split } from "@squonkstack/ui/split";
import { Text } from "@squonkstack/ui/text";
import { TextField } from "@squonkstack/ui/text-field";
import { VStack } from "@squonkstack/ui/vstack";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { Brand } from "../../src/brand.js";
import { LinkButton } from "../../src/linkbutton.js";
import { Chat } from "./Chat.js";
import { ChatModelDialog } from "./ChatModel.js";
import { deleteChat, deleteChats, listChats, type ChatSummary } from "./chats.js";
import { Graph } from "./Graph.js";
import { Neo4jDialog } from "./Neo4j.js";
import { ShowCypherDialog } from "./ShowCypher.js";
import { AppTheme } from "./theme.js";
import { forgetView, lastKey as lastKeyOf, saveView, viewOf } from "./local.js";
import { names } from "../../../src/p2p/advice.js";
import { readIce, turnOf } from "./network.js";
import { aboutRelay } from "../platform/wording.js";
import { FirstNameDialog, NameCard, NameDialog, SettingsArea } from "./SettingsArea.js";
import { NAME_CHOSEN, needsName } from "./names.js";
import type { ContextData } from "./Context.js";
import { ContextPanel, loadLayout, PANEL_INLINE, PeopleStack, saveLayout, SIDEBAR_INLINE, SidebarBody, Toggle, useMedia, type Layout } from "./Shell.js";
import "./shell.css";
import { loadSettings, saveSettings, wasSetUp, type Settings } from "./settings.js";
import { Setup } from "./Setup.js";
import { connect } from "./tabs.js";
import type { Row } from "./vine.js";

/** The site that says what Vine Context is: the app links back to it. */
const SITE = "https://vine-context.org/";

// One profile per tab that asks for one (#p=two), so two tabs in one browser can be two members.
// A name the worker won't take (it keeps to lower-case letters and digits, 12 at most) is "main" here too:
// otherwise the page would hold one profile's tab lock while the worker opened another's files.
const asked = new URLSearchParams(location.hash.slice(1)).get("p") ?? "";
const profile = /^[a-z0-9]{1,12}$/.test(asked) ? asked : "main";
// The example that ships with vine lives in a profile of its own, apart from the visitor's own identity and contexts.
const EXAMPLE = "example";
const isExample = profile === EXAMPLE;
/** Loads the page again on another profile. */
const goTo = (p: string) => {
  location.hash = p === "main" ? "" : `p=${p}`;
  location.reload();
};
// A first visit asks whether to explore the example (the hackathon demo) or start fresh, before anything is fetched.
// Only once, and never for a browser that has been set up or was sent to a profile of its own.
const WELCOMED = "vine-welcomed";
const firstVisit = profile === "main" && !location.hash && !localStorage.getItem(WELCOMED) && !wasSetUp("main") && !localStorage.getItem("vine-known-main");
// A browser that has never been used here is asked for the name others will see, before anything else, with a random one offered.
// Not in the example, which nobody else sees: it opens straight away under a random name, and the question waits for a start of one's own.
const askName = !isExample && needsName(localStorage, wasSetUp("main") || !!localStorage.getItem("vine-known-main"));

/** What holds for every context, said where it is always in view. Each line is a property of vine, not a promise about this page. */
function Assurances() {
  const items = [
    { icon: <LockIcon />, text: "Encrypted between members" },
    { icon: <LaptopIcon />, text: "Kept in this browser, on this computer" },
    { icon: <NetworkIcon />, text: "Shared peer to peer, with no server in between" },
    { icon: <VerifiedIcon />, text: "Every change signed by its author" },
  ];
  return (
    <Footer tone="page">
      <HStack gap="md" wrap justify="center">
        {items.map((it) => (
          <HStack key={it.text} gap="xxs" align="center">
            <Text as="span" tone="muted">
              {it.icon}
            </Text>
            <Text as="span" tone="muted" style={{ fontSize: "var(--squonk-roles-type-small)" }}>
              {it.text}
            </Text>
          </HStack>
        ))}
      </HStack>
    </Footer>
  );
}

function StartOrJoin({ onCreate, onJoin, onRelay, exampleLast }: { onCreate(name: string): Promise<void>; onJoin(code: string): Promise<void>; /** Opens the relay form. */ onRelay(): void; /** Someone with a context already came for another: starting and joining come first. */ exampleLast?: boolean }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"create" | "join">();
  // An error shows under the field it is about, and focus goes back there, so it isn't out of view at the top of the page.
  const [error, setError] = useState<{ which: "create" | "join"; message: string }>();
  const fields = { create: useRef<HTMLInputElement>(null), join: useRef<HTMLInputElement>(null) };
  const run = (which: "create" | "join", f: () => Promise<void>) => (e: FormEvent) => {
    e.preventDefault();
    setBusy(which);
    setError(undefined);
    void f()
      .catch((err) => {
        setError({ which, message: String(err?.message ?? err) });
        requestAnimationFrame(() => fields[which].current?.focus());
      })
      .finally(() => setBusy(undefined));
  };
  const relayButton = (which: "create" | "join") =>
    error?.which === which &&
    aboutRelay(error.message) && (
      <HStack>
        <Button variant="secondary" onClick={onRelay}>
          <NetworkIcon /> Set up a relay
        </Button>
      </HStack>
    );
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const example = (
    <Card variant="outlined">
      <VStack gap="sm">
        <Heading level={4} as="h2">Explore an example</Heading>
        <Text tone="secondary">
          Four people building Vine Context for a hackathon, over ten days: what they decided, what they changed their minds about, a disagreement they settled and one they didn't. It opens apart from your own
          contexts, and you can change anything in it.
        </Text>
        <HStack justify="end">
          <Button variant={exampleLast ? "secondary" : "primary"} onClick={() => goTo(EXAMPLE)}>
            Open the example
          </Button>
        </HStack>
      </VStack>
    </Card>
  );
  return (
    <VStack gap="lg">
      <VStack gap="xs">
        <Heading level={1}>Start or join a context</Heading>
        <Text tone="secondary">A context is what a group knows about a piece of work: its claims and its open questions. Every member keeps a full copy.</Text>
      </VStack>
      {!exampleLast && example}
      <Card variant="outlined">
        <form onSubmit={run("create", () => onCreate(slug))}>
          <VStack gap="sm">
            <Heading level={4} as="h2">Start a new context</Heading>
            <TextField label="Name" helperText={slug && slug !== name ? `It will be called ${slug}.` : "Lower-case letters, digits and dashes."} value={name} onChange={(e) => setName(e.target.value)} error={error?.which === "create" ? error.message : undefined} ref={fields.create} fullWidth autoComplete="off" />
            {relayButton("create")}
            <HStack justify="end">
              <Button type="submit" variant="primary" pending={busy === "create"} disabled={!slug || !!busy}>
                Create
              </Button>
            </HStack>
          </VStack>
        </form>
      </Card>
      <Card variant="outlined">
        <form onSubmit={run("join", () => onJoin(code.trim()))}>
          <VStack gap="sm">
            <Heading level={4} as="h2">Join with a code</Heading>
            <TextField label="Join code" helperText="It starts vine1_. Their Vine Context must be open to answer it." value={code} onChange={(e) => setCode(e.target.value)} error={error?.which === "join" ? error.message : undefined} ref={fields.join} fullWidth autoComplete="off" />
            {relayButton("join")}
            <HStack justify="end">
              <Button type="submit" variant="primary" pending={busy === "join"} disabled={!code.trim() || !!busy}>
                Join
              </Button>
            </HStack>
          </VStack>
        </form>
      </Card>
      {exampleLast && example}
    </VStack>
  );
}

function App() {
  const vine = useMemo(() => connect(profile), []);
  // The example opens without Set up: until it is done, nothing is fetched, search matches words and chat is off.
  const [settings, setSettings] = useState<Settings>(() => {
    const s = loadSettings(profile);
    return isExample && !s.done ? { ...s, meaning: false, rerank: false, chat: { kind: "none" } } : s;
  });
  const [booted, setBooted] = useState<Row>();
  const [failed, setFailed] = useState<string>();
  const [settingUp, setSettingUp] = useState(!settings.done && !isExample);
  /** Settings is open, at this tab of it. */
  const [inSettings, setInSettings] = useState<string>();
  /** The label ("" for none) of a join code someone used without the two browsers managing to connect. */
  const [blockedJoin, setBlockedJoin] = useState<string>();
  const [context, setContext] = useState<string>();
  /** Every context this browser has, and whether another is being started or joined. */
  const [contexts, setContexts] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  /** The context being opened as the page starts: building its store can take a few seconds. */
  const [opening, setOpening] = useState<string>();
  /** The saved files were missing when the page started: put back from the spare copy, or gone. */
  const [lost, setLost] = useState<"restored" | "gone">();
  /** A context that was just deleted from this browser, said once. */
  const [deleted, setDeleted] = useState<string>();
  /** Something a view asked the chat for ("help me settle this conflict"), until the chat takes it. */
  const [ask, setAsk] = useState<string>();
  /** Which panels are open, and their sizes: kept between visits. */
  const [layout, setLayoutNow] = useState<Layout>(() => loadLayout(isExample));
  const setLayout = (f: (l: Layout) => Layout) =>
    setLayoutNow((l) => {
      const next = f(l);
      saveLayout(next, isExample);
      return next;
    });
  /** Sizes are saved as a handle moves, without drawing the page again for each step. */
  const saveSizes = (group: string) => (sizes: number[]) => {
    layout.sizes[group] = sizes;
    saveLayout(layout, isExample);
  };
  const sidebarInline = useMedia(SIDEBAR_INLINE);
  const panelInline = useMedia(PANEL_INLINE);
  /** On a narrower screen, the panel open as a drawer. */
  const [drawer, setDrawer] = useState<"chats" | "panel">();
  /** The dialogs: your name, the chat's model, the way to Neo4j Browser, and the Cypher behind a question. */
  const [dialog, setDialog] = useState<"name" | "model" | "neo4j" | "cypher">();
  /** The header's graph button has room for its words. */
  const roomy = useMedia("(min-width: 560px)");
  /** The example's note was put away, for this visit. */
  const [exampleSeen, setExampleSeen] = useState(false);
  /** This context's saved chats, and the one on screen (none for a new chat). */
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [chatId, setChatId] = useState<string>();
  /** The context whose chat list has been read: the chat waits for it, so it opens on the right one. */
  const [chatsOf, setChatsOf] = useState<string>();
  const askChat = (text: string) => {
    if (settings.chat.kind === "none") return void (setNotice("Chat is off. Choose a chat model, or settle it by adding the claim that is right."), setDialog("model"));
    setDrawer(undefined);
    setLayout((l) => (l.graph ? { ...l, graph: false } : l));
    setAsk(text);
  };
  const lastKey = lastKeyOf(profile);
  const [data, setData] = useState<ContextData>();
  const relist = useCallback(() => {
    if (context) void listChats(profile, context).then(setChats, () => undefined);
  }, [context]);
  // A context opens on the chat that was open when it was last on screen, or its most recent one.
  useEffect(() => {
    if (!context) return;
    let stale = false;
    void listChats(profile, context)
      .catch(() => [])
      .then((all) => {
        if (stale) return;
        setChats(all);
        const last = viewOf(profile, context).chat;
        setChatId(last === null ? undefined : (all.find((c) => c.id === last)?.id ?? all[0]?.id));
        setChatsOf(context);
      });
    return () => {
      stale = true;
    };
  }, [context]);
  /** Leaves Settings or "add a context" for the chat, as a click in the chat list does. */
  const toChat = () => {
    setInSettings(undefined);
    setAdding(false);
    setDrawer(undefined);
    setLayout((l) => (l.graph ? { ...l, graph: false } : l));
  };
  const newChat = () => {
    if (context) saveView(profile, context, { chat: null });
    setChatId(undefined);
    toChat();
  };
  const openChat = (id: string) => {
    if (context) saveView(profile, context, { chat: id });
    setChatId(id);
    toChat();
  };
  const removeChat = async (id: string) => {
    await deleteChat(id).catch((e) => setNotice(String((e as Error)?.message ?? e)));
    if (id === chatId) newChat();
    relist();
  };
  const [notice, setNotice] = useState<string>();
  // What the worker was started with: changing it needs the page loaded again.
  const [bootedMeaning] = useState(settings.meaning);
  /** The first-visit question about the name is open. */
  const [askingName, setAskingName] = useState(askName);

  useEffect(() => {
    vine
      .ask<Row>("boot", { profile, embedder: settings.meaning ? "model" : "words", rerank: settings.rerank, defer: !settings.done, ice: readIce(), example: isExample, name: localStorage.getItem(NAME_CHOSEN) || undefined })
      .then(async (b) => {
        setBooted(b);
        // Asked for once the page is in use: a browser that agrees won't clear this page's storage when space runs short.
        void navigator.storage?.persist?.().catch(() => false);
        // This browser remembers that it has saved something here. Starting with nothing saved after that means the files went missing.
        const knownKey = `vine-known-${profile}`;
        if (!isExample) {
          if (localStorage.getItem(knownKey) && !b.saved_files) setLost("gone");
          else if (b.from_copy) setLost("restored");
          localStorage.setItem(knownKey, b.fingerprint);
        }
        setContexts(b.contexts);
        if (b.contexts.length) {
          // The one that was open last time, if this browser still has it.
          const last = localStorage.getItem(lastKey);
          const first = last && b.contexts.includes(last) ? last : b.contexts[0];
          setOpening(first);
          await vine.ask("open", { name: first });
          setContext(first);
          setOpening(undefined);
        }
      })
      .catch((e) => setFailed(String(e?.message ?? e)));
    // Once: the worker is this tab's vine for as long as the tab is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = useCallback(async () => {
    if (!context) return;
    const [info, status, claims, questions, conflicts] = await Promise.all([
      vine.host<Row>(context, "info"),
      // For the members who were found but can't be linked to: info doesn't list them.
      vine.host<Row>(context, "status").catch(() => ({}) as Row),
      vine.call<Row[]>(context, "beliefs", { limit: 200 }),
      vine.call<Row[]>(context, "open_questions", { limit: 200 }),
      vine.call<Row[]>(context, "conflicts", {}),
    ]);
    setData({ info, unreachable: status.unreachable ?? [], claims, questions, conflicts });
  }, [vine, context]);

  useEffect(() => {
    void refresh().catch((e) => setNotice(String(e?.message ?? e)));
    return vine.on((e) => {
      if (e.event === "recovering") setNotice("Rebuilding this context's store from its history. Nothing is lost.");
      if (e.event === "recovered") setNotice(undefined);
      // Someone used a join code from this browser and the two couldn't connect. Gone once anyone gets in.
      if (e.event === "join_blocked" && e.data.context === context) setBlockedJoin(String(e.data.invite?.label ?? ""));
      if (e.event === "joined") setBlockedJoin(undefined);
      if (["changed", "peers", "joined", "removed", "role", "recovered", "unreachable"].includes(e.event)) void refresh().catch(() => undefined);
    });
  }, [vine, refresh, context]);
  // A notice about one context's join code doesn't follow the person to another.
  useEffect(() => setBlockedJoin(undefined), [context]);

  /** Shows a context this browser has: opened in the worker if it isn't yet, and remembered for next time. */
  const show = async (name: string) => {
    await vine.ask("open", { name });
    setData(undefined);
    setContext(name);
    setContexts((all) => (all.includes(name) ? all : [...all, name]));
    setAdding(false);
    localStorage.setItem(lastKey, name);
  };

  /** A context's files are gone from this browser: what the page kept about it goes too, and another is shown. */
  const afterDelete = async (name: string, left: string[]) => {
    forgetView(profile, name);
    // Its chats go with it. A failure here leaves them in this browser, and is said.
    await deleteChats(profile, name).catch(() => setNotice(`${name} was deleted, but its saved chats could not be removed from this browser.`));
    setContexts(left);
    setDeleted(name);
    if (name !== context) return;
    setData(undefined);
    setContext(undefined);
    setInSettings(undefined);
    if (left[0]) await show(left[0]);
  };

  const finishSetup = (s: Settings) => {
    saveSettings(profile, s);
    setSettings(s);
    setSettingUp(false);
    if (s.meaning !== bootedMeaning) location.reload();
  };
  // Open contexts take a new name at once (the worker renames you in each), so the page stays as it is: the
  // context's people are read again, since a rename of your own sends no "changed".
  const renamed = (name: string) => {
    setBooted((b) => (b ? { ...b, name } : b));
    void refresh().catch(() => undefined);
  };

  let body;
  if (failed)
    body = (
      <Alert tone="error" title="Vine Context couldn't start">
        {failed}
      </Alert>
    );
  else if (!booted)
    body = (
      <HStack gap="sm" align="center">
        <Spinner label="Starting" />
        <Text tone="muted">Starting…</Text>
      </HStack>
    );
  else if (settingUp) body = <Setup vine={vine} settings={settings} onDone={finishSetup} name={<NameCard vine={vine} name={String(booted.name ?? "")} onSaved={renamed} />} />;
  else if (inSettings)
    body = (
      <SettingsArea
        vine={vine} settings={settings} booted={booted} backTo={context ?? "start"}
        tab={inSettings}
        contexts={contexts}
        context={context}
        locked={isExample}
        onOpen={(name) => void show(name).then(() => setInSettings(undefined), (e) => setNotice(String(e?.message ?? e)))}
        onDeleted={(name, left) => void afterDelete(name, left).catch((e) => setFailed(String(e?.message ?? e)))}
        about={data && context ? { description: data.info.description ? String(data.info.description) : null, admin: data.info.you?.role === "admin", onChanged: () => void refresh().catch(() => undefined) } : undefined}
        onBack={() => setInSettings(undefined)}
        onSettings={finishSetup}
        onName={renamed}
      />
    );
  else if (opening && !context)
    body = (
      <HStack gap="sm" align="center">
        <Spinner label="Opening the context" />
        <Text tone="muted">Opening {opening}…</Text>
      </HStack>
    );
  else if (!context || adding)
    body = (
      <VStack gap="md">
        {context && (
          <HStack>
            <Button variant="ghost" onClick={() => setAdding(false)}>
              <ArrowLeftIcon /> Back to {context}
            </Button>
          </HStack>
        )}
        <StartOrJoin
          onCreate={async (name) => {
            await vine.ask("create", { name });
            await show(name);
          }}
          onJoin={async (code) => {
            const r = await vine.ask<Row>("join", { code });
            await show(r.context);
          }}
          onRelay={() => setInSettings("connection")}
          exampleLast={contexts.length > 0}
        />
      </VStack>
    );
  else if (!data || chatsOf !== context)
    body = (
      <HStack gap="sm" align="center">
        <Spinner label="Opening the context" />
        <Text tone="muted">Opening {context}…</Text>
      </HStack>
    );

  /** The context is open and nothing else is asked for: the workspace fills the screen. */
  const working = !!(booted && !settingUp && !inSettings && context && !adding && data && chatsOf === context && !failed);
  /** The frame (chats beside the main area) is there once the app is set up. */
  const framed = !!(booted && !settingUp && !failed);
  const showSidebar = framed && sidebarInline && layout.sidebar;
  const linked = data ? (data.info.people ?? []).filter((p: Row) => p.online && p.name !== data.info.you?.name).length : 0;
  const unreachable: string[] = data ? data.unreachable.map((u: Row) => String(u.name)) : [];

  const sidebarProps = {
    context,
    contexts,
    chats: context ? chats : [],
    chatId: working ? chatId : undefined,
    you: data?.info.you,
    name: booted?.name ? String(booted.name) : undefined,
    onEditName: () => (setDialog("name"), setDrawer(undefined)),
    example: isExample,
    site: SITE,
    onOpenContext: (c: string) => void show(c).then(toChat, (e) => setNotice(String(e?.message ?? e))),
    onAddContext: isExample ? undefined : () => (setAdding(true), setInSettings(undefined), setDrawer(undefined)),
    onManage: isExample ? undefined : () => (setInSettings("contexts"), setDrawer(undefined)),
    onLeaveExample: () => goTo("main"),
    onNewChat: newChat,
    onOpenChat: openChat,
    onDeleteChat: (id: string) => void removeChat(id),
    onSettings: () => (setInSettings("you"), setDrawer(undefined)),
  };

  const notices = (
    <>
      {lost === "gone" && (
        <Alert tone="error" title="This browser's saved contexts are missing" onDismiss={() => setLost(undefined)}>
          Vine Context had saved your identity and contexts in this browser, and they are no longer there, so it has started afresh. Contexts you shared are still with the other members: ask one of them for a new join code.
        </Alert>
      )}
      {lost === "restored" && (
        <Alert tone="warning" variant="tinted" onDismiss={() => setLost(undefined)}>
          This browser's saved files were missing and have been put back from a spare copy. Nothing should be lost.
        </Alert>
      )}
      {deleted && (
        <Alert tone="success" variant="tinted" onDismiss={() => setDeleted(undefined)}>
          {deleted} was deleted from this browser. Other members keep their copies.
        </Alert>
      )}
      {working && isExample && !exampleSeen && (
        <Alert tone="info" variant="tinted" onDismiss={() => setExampleSeen(true)}>
          <strong>This is the demo.</strong> You are {String(booted?.name ?? "its creator")}, who started it. Drag the slider back through ten days, select an item to see its links, or record something of your own: it stays in this
          browser.{" "}
          {settings.chat.kind === "none" && (
            <>
              <LinkButton onClick={() => setDialog("model")}>Turn on chat</LinkButton> to ask it things in plain words.{" "}
            </>
          )}
          <LinkButton onClick={() => goTo("main")}>{wasSetUp("main") ? "Leave the example" : "Start or join a context of your own"}</LinkButton>
        </Alert>
      )}
      {notice && (
        <Alert tone="warning" variant="tinted" onDismiss={() => setNotice(undefined)}>
          {notice}
        </Alert>
      )}
      {working && blockedJoin !== undefined && (
        <Alert tone="warning" variant="tinted" title={blockedJoin ? `Someone used the join code "${blockedJoin}", but couldn't connect` : "Someone used your join code, but couldn't connect"} onDismiss={() => setBlockedJoin(undefined)}>
          <HStack gap="sm" align="center" justify="between" wrap>
            <Text>
              {turnOf(readIce())
                ? "Neither a direct link nor this browser's relay got through to them. Check the relay in Settings. The code still works."
                : "Your networks block direct links, so they aren't in yet. A relay gets through, and only one of you needs one. The code still works once a relay is set."}
            </Text>
            <Button variant="secondary" onClick={() => setInSettings("connection")}>
              <NetworkIcon /> {turnOf(readIce()) ? "Check the relay" : "Set up a relay"}
            </Button>
          </HStack>
        </Alert>
      )}
      {/* With a link to anyone, changes still arrive, passed along: nothing for the person to do. */}
      {working && !linked && unreachable.length > 0 && (
        <Alert tone="warning" variant="tinted" title={`Found ${names(unreachable)}, but couldn't link`}>
          <HStack gap="sm" align="center" justify="between" wrap>
            <Text>
              {turnOf(readIce())
                ? "Neither a direct link nor this browser's relay got through. Check the relay in Settings."
                : "Your networks block direct links. A relay gets through, and only one of you needs one. Nothing is lost: changes are sent once you link."}
            </Text>
            <Button variant="secondary" onClick={() => setInSettings("connection")}>
              <NetworkIcon /> {turnOf(readIce()) ? "Check the relay" : "Set up a relay"}
            </Button>
          </HStack>
        </Alert>
      )}
    </>
  );

  // The header over the main area: the way to the chats where they are hidden, the context, its people, and the panels.
  const graphOn = layout.graph;
  const panelOn = panelInline ? layout.panel : drawer === "panel";
  const header = framed && (working || !showSidebar) && (
    <header style={{ display: "flex", alignItems: "center", gap: roomy ? "var(--squonk-spacing-md)" : "var(--squonk-spacing-xs)", padding: roomy ? "var(--squonk-spacing-sm) var(--squonk-spacing-md) var(--squonk-spacing-sm) var(--squonk-spacing-lg)" : "var(--squonk-spacing-xs) var(--squonk-spacing-sm)", minHeight: roomy ? 60 : 52, borderBottom: "1px solid var(--squonk-roles-color-divider)" }}>
      {!showSidebar && (
        <IconButton
          icon={sidebarInline ? <SidebarOpenIcon /> : <MenuIcon />}
          label="Show the chats"
          variant="ghost"
          onClick={() => (sidebarInline ? setLayout((l) => ({ ...l, sidebar: true })) : setDrawer("chats"))}
        />
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        {working ? (
          // The name opens what the context is for, where an admin can change it.
          <button type="button" className="vine-about" title={`About ${context}`} onClick={() => setInSettings("contexts")}>
            <VStack gap="none">
              <Heading level={5} as="h1" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {context}
              </Heading>
              {data?.info.description && (
                <Text tone="muted" truncate style={{ fontSize: "var(--squonk-roles-type-small)" }}>
                  {String(data.info.description)}
                </Text>
              )}
            </VStack>
          </button>
        ) : (
          !showSidebar && (
            <a href={SITE} style={{ color: "inherit", textDecoration: "none" }} aria-label="Vine Context, the site">
              <Brand />
            </a>
          )
        )}
      </div>
      {working && data && context && (
        <HStack gap={roomy ? "sm" : "xs"} align="center" style={{ flex: "none" }}>
          <PeopleStack vine={vine} context={context} data={data} canInvite={!isExample} compact={!sidebarInline} tiny={!roomy} onEditName={() => setDialog("name")} />
          {/* The graph is a page: its button says so in words, and takes you there and back. */}
          {roomy ? (
            <Button variant={graphOn ? "secondary" : "ghost"} aria-pressed={graphOn} aria-label="View the graph" onClick={() => setLayout((l) => ({ ...l, graph: !l.graph }))}>
              <ExploreIcon /> View the graph
            </Button>
          ) : (
            <IconButton icon={<ExploreIcon />} label="View the graph" aria-pressed={graphOn} variant={graphOn ? "secondary" : "ghost"} onClick={() => setLayout((l) => ({ ...l, graph: !l.graph }))} />
          )}
          <Toggle
            icon={panelOn ? <DetailPanelCloseIcon /> : <DetailPanelOpenIcon />}
            label={panelOn ? "Hide claims and questions" : "Show claims and questions"}
            on={panelOn}
            badge={!panelOn && data.conflicts.length ? <Badge tone="warning">{data.conflicts.length}</Badge> : undefined}
            onClick={() => (panelInline ? setLayout((l) => ({ ...l, panel: !l.panel })) : setDrawer(panelOn ? undefined : "panel"))}
          />
        </HStack>
      )}
    </header>
  );

  let main: React.ReactNode;
  if (working && data && context) {
    const chat = (
      <Chat
        key={context}
        vine={vine}
        profile={profile}
        context={context}
        config={settings.chat}
        data={data}
        chatId={chatId}
        onChatId={(id) => (setChatId(id), relist())}
        onSaved={relist}
        ask={ask}
        onAsked={() => setAsk(undefined)}
        onModel={() => setDialog("model")}
        onEditName={() => setDialog("name")}
      />
    );
    const graph = <Graph vine={vine} context={context} fill />;
    // The graph's page: the whole of the conversation's place, with the way back and the way on to Neo4j Browser.
    const graphPage = (
      <div style={{ height: "100%", display: "flex", flexDirection: "column", minHeight: 0 }}>
        <HStack gap="xs" align="center" justify="between" style={{ padding: "var(--squonk-spacing-sm) var(--squonk-spacing-md) 0" }}>
          <HStack gap="sm" align="center" style={{ minWidth: 0 }}>
            {roomy ? (
              <Button variant="ghost" onClick={() => setLayout((l) => ({ ...l, graph: false }))}>
                <ArrowLeftIcon /> Back to the chat
              </Button>
            ) : (
              <IconButton icon={<ArrowLeftIcon />} label="Back to the chat" variant="ghost" onClick={() => setLayout((l) => ({ ...l, graph: false }))} />
            )}
            {roomy && (
              <Heading level={5} as="h2">
                The graph
              </Heading>
            )}
          </HStack>
          {/* One line at every width: a phone gets the short names. */}
          <HStack gap="xs" align="center" style={{ flex: "none" }}>
            <Button variant="secondary" aria-label="Show the Cypher" onClick={() => setDialog("cypher")}>
              {roomy ? "Show the Cypher" : "Cypher"}
            </Button>
            <Button variant="primary" aria-label="View in Neo4j Browser" onClick={() => setDialog("neo4j")}>
              <ExternalLinkIcon /> {roomy ? "View in Neo4j Browser" : "Neo4j"}
            </Button>
          </HStack>
        </HStack>
        <div style={{ flex: 1, minHeight: 0, padding: "var(--squonk-spacing-sm) var(--squonk-spacing-md)" }}>{graph}</div>
      </div>
    );
    const centre = layout.graph ? graphPage : chat;
    const panel = <ContextPanel vine={vine} context={context} data={data} refresh={refresh} tab={layout.tab} onTab={(tab) => setLayout((l) => ({ ...l, tab }))} onAsk={askChat} />;
    main =
      panelInline && layout.panel ? (
        <ResizablePanels defaultLayout={layout.sizes.panel} onLayout={saveSizes("panel")}>
          <ResizablePanel id="centre" minSize="420px">
            {centre}
          </ResizablePanel>
          <ResizableHandle label="Resize claims and questions" />
          <ResizablePanel id="context" defaultSize="400px" minSize="300px" maxSize={50}>
            {panel}
          </ResizablePanel>
        </ResizablePanels>
      ) : (
        centre
      );
    main = (
      <>
        {main}
        {!panelInline && (
          <Drawer open={drawer === "panel"} onClose={() => setDrawer(undefined)} placement="end" size={sidebarInline ? "md" : "lg"} title={context}>
            <ContextPanel vine={vine} context={context} data={data} refresh={refresh} tab={layout.tab} onTab={(tab) => setLayout((l) => ({ ...l, tab }))} onAsk={askChat} inDrawer />
          </Drawer>
        )}
        <Neo4jDialog open={dialog === "neo4j"} onClose={() => setDialog(undefined)} vine={vine} context={context} />
        <ShowCypherDialog open={dialog === "cypher"} onClose={() => setDialog(undefined)} vine={vine} context={context} />
      </>
    );
  } else
    main = (
      <div style={{ height: "100%", overflowY: "auto" }}>
        <Container size="tablet">
          <VStack gap="lg" style={{ paddingBlock: "var(--squonk-spacing-lg)" }}>
            {!framed && (
              <Split align="center">
                <Brand />
                <Link href={SITE} variant="subtle" underline="hover">
                  vine-context.org
                </Link>
              </Split>
            )}
            {body}
            <Assurances />
          </VStack>
        </Container>
      </div>
    );

  const noticeBar = (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--squonk-spacing-xs)", padding: "0 var(--squonk-spacing-md)" }}>
      {notices}
    </div>
  );

  return (
    <div style={{ display: "flex", height: "100dvh", overflow: "hidden" }}>
      {showSidebar && (
        <Sidebar width="280px" style={{ height: "100%", overflow: "hidden" }}>
          <SidebarBody {...sidebarProps} close={<IconButton icon={<SidebarCloseIcon />} label="Hide the chats" variant="ghost" onClick={() => setLayout((l) => ({ ...l, sidebar: false }))} />} />
        </Sidebar>
      )}
      {framed && !sidebarInline && (
        <Drawer open={drawer === "chats"} onClose={() => setDrawer(undefined)} placement="start" size="sm" title="Chats" showCloseButton>
          <div>
            <SidebarBody {...sidebarProps} />
          </div>
        </Drawer>
      )}
      <main style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", height: "100%" }}>
        {header}
        {(lost || deleted || notice || (working && ((isExample && !exampleSeen) || blockedJoin !== undefined || (!linked && unreachable.length > 0)))) && <div style={{ paddingBlock: "var(--squonk-spacing-xs)" }}>{noticeBar}</div>}
        <div style={{ flex: 1, minHeight: 0 }}>{main}</div>
      </main>
      {booted && !failed && (
        <FirstNameDialog
          open={askingName}
          vine={vine}
          name={String(booted.name ?? "")}
          onSaved={(name) => {
            localStorage.setItem(NAME_CHOSEN, name);
            setAskingName(false);
            renamed(name);
          }}
        />
      )}
      {booted && <NameDialog open={dialog === "name"} onClose={() => setDialog(undefined)} vine={vine} name={String(booted.name ?? "")} onSaved={renamed} />}
      <ChatModelDialog open={dialog === "model"} chat={settings.chat} onClose={() => setDialog(undefined)} onSave={(chat) => finishSetup({ ...settings, done: true, chat })} />
    </div>
  );
}

// Installable, and opens with no network (sw.js). Not on a test server's other pages, and never in the way of the app starting.
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) void navigator.serviceWorker.register("./sw.js").catch(() => undefined);

/**
 * The first visit's question: the example, or a start of one's own. Asked before the app starts, so nothing runs
 * or is fetched until it is answered, and asked again on a reload until it is.
 */
function FirstChoice() {
  const [fresh, setFresh] = useState(false);
  const choose = (example: boolean) => {
    localStorage.setItem(WELCOMED, "1");
    if (example) goTo(EXAMPLE);
    else setFresh(true);
  };
  if (fresh) return <App />;
  return (
    <div style={{ minHeight: "100dvh", display: "flex", flexDirection: "column" }}>
      <div style={{ padding: "var(--squonk-spacing-md)" }}>
        <Brand />
      </div>
      <div style={{ flex: 1 }} />
      <Assurances />
      <Modal open title="Welcome to Vine Context" size="lg" closeOnBackdrop={false}>
        <VStack gap="md">
          <Text tone="secondary">
            What a group knows, kept as dated claims and open questions. It runs in this browser, with no account and no server, and shares straight with the people you invite.
          </Text>
          <Grid minColumnWidth="15rem" gap="md">
            <Card variant="outlined" className="vine-choice">
              <div className="vine-choice-body">
                <Heading level={5} as="h3">
                  Explore the hackathon demo
                </Heading>
                <Text tone="secondary">An example context with its graph: four people building Vine Context over ten days. Nothing is downloaded.</Text>
                <Button variant="primary" fullWidth onClick={() => choose(true)}>
                  <ExploreIcon /> Explore the demo
                </Button>
              </div>
            </Card>
            <Card variant="outlined" className="vine-choice">
              <div className="vine-choice-body">
                <Heading level={5} as="h3">
                  Start fresh
                </Heading>
                <Text tone="secondary">Choose a name and what to download, then start a context or join one with a code.</Text>
                <Button variant="secondary" fullWidth onClick={() => choose(false)}>
                  Start fresh
                </Button>
              </div>
            </Card>
          </Grid>
          <Text tone="muted" style={{ fontSize: "var(--squonk-roles-type-small)" }}>
            You can open the demo later from Start or join a context.
          </Text>
        </VStack>
      </Modal>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<AppTheme>{firstVisit ? <FirstChoice /> : <App />}</AppTheme>);
