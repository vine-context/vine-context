// Chat with a context, as an agent's chat is with the vine-context plugin:
// the model replies freely, a line shows each tool that was used, and vine's
// own views (the MCP Apps: the receipt of a write, the conflicts, the graph)
// are shown in the conversation where an agent's host would show them.
//
// Two ways to a reply, by what the model can do:
//   - A model behind a server that takes tools (models/agent.ts) is given
//     vine's tools and chooses among them itself, over several steps.
//   - Any other model (a small one in the browser, or a server that turns
//     tools down) replies freely with the context plugged in by hooks
//     (models/harness.ts): the page looks the message up first and hands the
//     model what bears on it, and afterwards offers to record a fact or an
//     unknown the message gave, under the reply.
// Either way the page makes every call, and a write can be taken back from
// its receipt while vine still holds it.
//
// This panel is the conversation only. The list of saved chats is the
// shell's (main.tsx): it says which chat to show (`chatId`), and hears when
// a new one starts (`onChatId`) or one is saved (`onSaved`).
import { Alert } from "@squonkstack/ui/alert";
import { Badge } from "@squonkstack/ui/badge";
import { Block } from "@squonkstack/ui/block";
import { Button } from "@squonkstack/ui/button";
import { Code } from "@squonkstack/ui/code";
import { EmptyState } from "@squonkstack/ui/empty-state";
import { Heading } from "@squonkstack/ui/heading";
import { HStack } from "@squonkstack/ui/hstack";
import { ChatIcon, ChevronDownIcon, ChevronRightIcon, EditIcon, HelpIcon, HiddenIcon, KeyIcon, QuoteIcon, SendIcon, VisibleIcon } from "@squonkstack/ui/icon";
import { IconButton } from "@squonkstack/ui/icon-button";
import { Text } from "@squonkstack/ui/text";
import { Textarea } from "@squonkstack/ui/textarea";
import { VStack } from "@squonkstack/ui/vstack";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LinkButton } from "../../src/linkbutton.js";
import { Conflicts } from "../../src/views/Conflicts.js";
import { Receipt } from "../../src/views/Receipt.js";
import { agentTurn, NoTools, trimWire, type ToolSpec, type Wire } from "../models/agent.js";
import { addTurn, APP_OPTIONS, asItems, askTurn, capture, classify, SEARCH_LIMIT, type Classified, type Item, type Mode, type Notebook } from "../models/chat.js";
import { checkGpu, fit, GpuLost, lostAt, type Gpu } from "../models/gpu.js";
import { doesOf, freeReply, HISTORY, recall, SERVER_HISTORY, type History } from "../models/harness.js";
import { LOCAL_MODELS, type ProviderConfig } from "../models/provider.js";
import { callTool, viewData, workerBridge } from "./bridge.js";
import { loadChat, saveChat } from "./chats.js";
import type { ContextData } from "./Context.js";
import { Graph } from "./Graph.js";
import { saveView } from "./local.js";
import { Progress } from "./Progress.js";
import { providerFor } from "./provider-cache.js";
import { isSillyName } from "./names.js";
import type { Row, Vine } from "./vine.js";

/** One tool call made for a reply. */
interface Step {
  tool: string;
  args: Row;
  result?: unknown;
  error?: string;
}
/** An offer to record, from before the after-turn hook recorded by itself: a saved chat may still hold one. */
interface Suggestion {
  tool: "add_claim" | "ask_question";
  args: Row;
  /** What a new fact was linked to, said beside it. */
  target?: { kind: string; text: string };
}
interface Message {
  id: number;
  from: "you" | "vine";
  text: string;
  steps?: Step[];
  /** Items listed under the reply. */
  items?: { kind: string; text: string }[];
  suggest?: Suggestion;
  /** The after-turn hook is still deciding whether there is something to record. */
  capturing?: boolean;
  failed?: boolean;
  /** The failure was the chat model's graphics giving out: the reply offers the way to another model. */
  gpu?: boolean;
  seconds?: number;
}
type Reply = Omit<Message, "id" | "from">;

const LINKED: Record<string, string> = { answers: "It answers", replaces: "It replaces", supports: "It supports" };
const small = { fontSize: "var(--squonk-roles-type-small)" } as const;
/** The width a conversation reads well at, as Claude's and ChatGPT's do. */
const COLUMN = "46rem";

/** Shown where an agent's host would show the explorer: asked for in words, not a tool of the model. */
const SHOW_GRAPH: ToolSpec = {
  name: "open_view",
  title: "Show the graph",
  kind: "read",
  description: "Show the person this context as a graph they can explore, here in the chat. Use it when they ask to see the graph, a map or picture of the context, or how things connect. It takes no arguments.",
  input: {},
};
/** The before-turn hook's lookup, as its line under the reply says it. */
const RECALL = "Looked in the context";

/** What a step came to, in a few words. */
function outcome(s: Step): string {
  if (s.error) return "failed";
  if (Array.isArray(s.result)) return `${s.result.length} ${s.result.length === 1 ? "result" : "results"}`;
  if (s.tool === "open_view") return "shown above";
  return "done";
}

/** Where the eye's choice is kept, for this browser: are tool calls open when a reply arrives? */
const TOOLS_OPEN_KEY = "vine-tools-open";
const readToolsOpen = () => {
  try {
    return localStorage.getItem(TOOLS_OPEN_KEY) === "1";
  } catch {
    return false;
  }
};

/** Steps that are the answer itself (the graph asked for, the conflicts found), not a trace of the work: shown open. */
const isAnswer = (s: Step) => !s.error && (s.tool === "open_view" || (s.tool === "conflicts" && Array.isArray(s.result) && s.result.length > 0));

/**
 * One tool call, as a row that opens to vine's own view of it (the receipt of
 * a write) or, where there is none, to what went in and what came back.
 * Closed unless the eye says open; each row can be opened or closed on its own,
 * until the eye is changed again.
 */
function ToolStep({ step, title, view, defaultOpen }: { step: Step; title: string; view: ReactNode; defaultOpen: boolean }) {
  const [own, setOwn] = useState<boolean>();
  useEffect(() => setOwn(undefined), [defaultOpen]);
  const open = own ?? (defaultOpen || isAnswer(step));
  return (
    <VStack gap="xxs">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOwn(!open)}
        style={{ all: "unset", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "var(--squonk-spacing-xs)", width: "fit-content", flexWrap: "wrap" }}
      >
        <Text as="span" tone="muted" style={{ display: "inline-flex" }}>
          {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
        </Text>
        <Badge tone={step.error ? "error" : "neutral"} variant="dot">
          {title}
        </Badge>
        <Text as="span" tone="muted" style={small}>
          {outcome(step)}
        </Text>
      </button>
      {open &&
        (view ?? (
          <div style={{ maxHeight: "16rem", overflow: "auto" }}>
            <Code block>{JSON.stringify({ tool: step.tool, input: step.args, ...(step.error ? { error: step.error } : { result: step.result }) }, null, 1).slice(0, 4000)}</Code>
          </div>
        ))}
    </VStack>
  );
}

/** An offer left under a reply in a chat saved before recording was automatic: record it, or let it go. */
function SuggestionCard({ s, onRecord, onDismiss }: { s: Suggestion; onRecord(): Promise<void>; onDismiss(): void }) {
  const [busy, setBusy] = useState(false);
  const how = Object.keys(LINKED).find((k) => s.args[k]?.length);
  return (
    <Block bordered radius="lg" padding="sm" background="subtle">
      <VStack gap="xs">
        <HStack gap="xs" align="center">
          <Text as="span" tone="muted">
            {s.tool === "add_claim" ? <QuoteIcon /> : <HelpIcon />}
          </Text>
          <Text variant="eyebrow" tone="muted">
            {s.tool === "add_claim" ? "Record this as a claim?" : "Add this to the open questions?"}
          </Text>
        </HStack>
        <Text>{String(s.args.text)}</Text>
        {how && s.target && (
          <Text tone="muted" style={small}>
            {LINKED[how]}: "{s.target.text}"
          </Text>
        )}
        <HStack gap="xs">
          <Button variant="secondary" pending={busy} onClick={() => (setBusy(true), void onRecord().finally(() => setBusy(false)))}>
            {s.tool === "add_claim" ? "Record" : "Add question"}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onDismiss}>
            Not now
          </Button>
        </HStack>
      </VStack>
    </Block>
  );
}

export interface ChatProps {
  vine: Vine;
  profile: string;
  context: string;
  config: ProviderConfig;
  data: ContextData;
  /** The saved chat to show; none for a new one. */
  chatId?: string;
  /** A new chat was started here, by its first message. */
  onChatId(id: string): void;
  /** A chat was saved: the list beside it may have changed. */
  onSaved(): void;
  /** A message another view wants sent, as if the person had typed it. */
  ask?: string;
  onAsked?(): void;
  /** Opens the choice of chat model. */
  onModel(): void;
  /** Opens the form that changes your name. */
  onEditName(): void;
}

/** The graphics check, once a visit: it doesn't change while the page is open. */
let gpuCheck: Promise<Gpu> | undefined;

/** Why a model in the browser can't run on this device, or nothing when it can (or may). */
function useCantRun(config: ProviderConfig): string | undefined {
  const [why, setWhy] = useState<string>();
  const model = config.kind === "webllm" ? config.model : undefined;
  useEffect(() => {
    setWhy(undefined);
    if (!model) return;
    let stale = false;
    void (gpuCheck ??= checkGpu()).then((gpu) => {
      const m = LOCAL_MODELS.find((x) => x.id === model);
      const f = fit(gpu, m?.vramMb ?? 0, lostAt(model));
      if (!stale && f.state === "no") setWhy(f.why);
    });
    return () => {
      stale = true;
    };
  }, [model]);
  return why;
}

const MODE_KEY = "vine-chat-mode";
const readMode = (): Mode => {
  try {
    return localStorage.getItem(MODE_KEY) === "add" ? "add" : "ask";
  } catch {
    return "ask";
  }
};

export function Chat({ vine, profile, context, config, data, chatId, onChatId, onSaved, ask, onAsked, onModel, onEditName }: ChatProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  /** The chat on screen has been read (or is new): nothing is sent or saved before. */
  const [loaded, setLoaded] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const created = useRef(0);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState<string[]>([]);
  const [loading, setLoading] = useState<{ value: number; note: string }>();
  const [spec, setSpec] = useState<Row>();
  /** The eye: tool calls open as replies arrive, or closed to a line each. */
  const [toolsOpen, setToolsOpen] = useState(readToolsOpen);
  const nextId = useRef(1);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  /** The conversation so far, as the model server takes it. */
  const wire = useRef<Wire>([]);
  /** The server turned tools down once: it isn't asked again. */
  const noTools = useRef(false);
  /** The id this panel gave a chat it started: when it comes back as `chatId`, what is on screen is already it. */
  const own = useRef<string | undefined>(undefined);
  /** The id the messages on screen are saved under. */
  const current = useRef<string | undefined>(undefined);
  const provider = providerFor(config);
  /** A model in the browser is given one short job a message: the person says which, Ask or Add. */
  const switched = config.kind === "webllm";
  const [mode, setMode] = useState<Mode>(readMode);
  const cantRun = useCantRun(config);
  const chooseMode = (m: Mode) => {
    setMode(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      // Not kept: it holds for this visit.
    }
    input.current?.focus();
  };
  // Another model starts afresh: what the last one couldn't do says nothing about it.
  useEffect(() => {
    noTools.current = false;
  }, [config]);

  // In braces: newer browsers return a Promise from scrollIntoView, and an effect must return nothing or a cleanup.
  useEffect(() => {
    void end.current?.scrollIntoView({ block: "nearest" });
  }, [messages, busy, working]);
  // The context's tools and guide, as its host describes them.
  useEffect(() => {
    void vine.host<Row>(context, "describe").then(setSpec, () => setSpec(undefined));
  }, [vine, context]);

  // The chat the shell asks for is read from this browser, or an empty one is shown.
  useEffect(() => {
    if (chatId && chatId === own.current) return;
    let stale = false;
    setLoaded(false);
    void (async () => {
      const saved = chatId ? await loadChat<Message>(chatId).catch(() => undefined) : undefined;
      if (stale) return;
      const found = saved && saved.profile === profile && saved.context === context ? saved : undefined;
      setMessages(found?.messages ?? []);
      wire.current = (found?.wire as Wire | undefined) ?? [];
      nextId.current = Math.max(0, ...(found?.messages ?? []).map((m) => m.id)) + 1;
      created.current = found?.created ?? 0;
      current.current = found?.id;
      own.current = undefined;
      setSaveError(undefined);
      setLoaded(true);
      if (!matchMedia("(pointer: coarse)").matches) input.current?.focus();
    })();
    return () => {
      stale = true;
    };
  }, [profile, context, chatId]);

  // Saved after every message, so closing the tab loses nothing that was on screen.
  useEffect(() => {
    const id = current.current;
    if (!loaded || !id || !messages.length) return;
    const first = messages.find((m) => m.from === "you")?.text ?? messages[0]!.text;
    const title = first.replace(/\s+/g, " ").trim();
    // A suggestion still being worked out is saved as none.
    const kept = messages.map(({ capturing: _c, ...m }) => m);
    void saveChat({ id, profile, context, title: title.length > 80 ? `${title.slice(0, 79)}…` : title, created: created.current, updated: Date.now(), messages: kept, wire: wire.current })
      .then(() => (setSaveError(undefined), onSaved()))
      .catch((e) => setSaveError(String((e as Error)?.message ?? e)));
    // `onSaved` changes on every render of the shell.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, loaded]);

  // A view elsewhere on the page asked for something: it is sent as a message, once.
  useEffect(() => {
    // Not before the context's tools are known: a model that takes tools would be sent down the other path.
    if (!ask || busy || !loaded || !provider || (config.kind === "openai" && !spec)) return;
    onAsked?.();
    void send(ask);
    // Only when something new is asked, or the tools arrive: `send` and `busy` change on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, spec, loaded]);

  const titles = useMemo(() => new Map<string, string>([...[...((spec?.tools ?? []) as ToolSpec[]), SHOW_GRAPH].map((t): [string, string] => [t.name, t.title]), ["recall", RECALL]]), [spec]);

  // Craig, 19 Dec 2026: where the device can't run the model in the browser (no WebGPU, or a phone too low spec), chat
  // is turned off with a note, rather than left to fail or crawl.
  if (provider && cantRun)
    return (
      <Column centred>
        <EmptyState
          icon={<ChatIcon />}
          title="Chat can't run on this device"
          body={`${cantRun} The Claims and Questions panel still does everything chat does. To chat here, use your own model's address and key.`}
          action={
            <Button variant="primary" onClick={onModel}>
              <KeyIcon /> Choose a chat model
            </Button>
          }
        />
      </Column>
    );

  if (!provider)
    return (
      <Column centred>
        <EmptyState
          icon={<ChatIcon />}
          title="Chat is off"
          body="The Claims and Questions panel does everything chat does. To talk with your context in plain words, add your own model's address and key, or use a small model that runs here."
          action={
            <Button variant="primary" onClick={onModel}>
              <KeyIcon /> Choose a chat model
            </Button>
          }
        />
      </Column>
    );

  const add = (m: Omit<Message, "id">) => {
    const id = nextId.current++;
    setMessages((all) => [...all, { ...m, id }]);
    return id;
  };
  const patch = (id: number, f: (m: Message) => Message) => setMessages((all) => all.map((m) => (m.id === id ? f(m) : m)));
  const notebook: Notebook = {
    async search(query) {
      return asItems((await vine.call<Row[]>(context, "search", { query, limit: SEARCH_LIMIT })) ?? []);
    },
  };

  /** What a session's hooks tell an agent, with the context's own guide: who it is talking to, where, and what belongs there. */
  const system = () => {
    const people = (data.info.people ?? []).length;
    return [
      `You are a helpful assistant, talking with ${data.info.you?.name ?? "a member of a group"}. Answer whatever they ask or say, as a good chat assistant would.`,
      `This chat is connected to "${context}", a shared context of Vine Context: what a group knows, as dated claims and open questions, kept by every member and synced between them. It holds ${data.claims.length} current ${data.claims.length === 1 ? "claim" : "claims"} and ${data.questions.length} open ${data.questions.length === 1 ? "question" : "questions"}, and has ${people} ${people === 1 ? "person" : "people"} in it.${data.info.description ? ` It is for: ${data.info.description}` : ""}`,
      "Use the context's tools during ordinary conversation, not only when asked. When the person states a decision, a fact or something still unknown that fits what the context is for, record it (add_claim, ask_question), searching first for what is already there and linking to it. Before answering what the group may already know, look there (search, open_questions).",
      ...(data.info.you?.name ? [`What you record is read by the other members and their agents, so write it to stand alone: use "${data.info.you.name}" in place of "I", "me" or "my".`] : []),
      "Reply in plain sentences, briefly, as a person would. Always end your turn with a reply in words, even when all you did was record something: the tool calls themselves are shown quietly, so without your reply the person hears nothing. Say what you recorded in one short line; the person sees each record beside your reply, with a way to undo it. Don't show ids unless asked.",
      String(spec?.guide ?? ""),
    ].join("\n\n");
  };

  /** A turn with a model that chooses its own tools. */
  async function asAgent(say: string, cfg: Extract<ProviderConfig, { kind: "openai" }>): Promise<Reply> {
    const steps: Step[] = [];
    const t = await agentTurn(
      {
        baseUrl: cfg.baseUrl,
        model: cfg.model,
        apiKey: cfg.apiKey,
        system: system(),
        tools: [...((spec?.tools ?? []) as ToolSpec[]), SHOW_GRAPH],
        call: async (tool, args) => {
          const result = await callTool(vine, context, tool, args);
          // The model is told the graph is on screen, not sent the whole of it.
          return tool === "open_view" ? { shown: "the graph, in the chat", items: (result as Row).nodes?.length, links: (result as Row).edges?.length } : result;
        },
        onStep: (s) => {
          steps.push({ tool: s.tool, args: s.args, result: s.result, error: s.error });
          setWorking((w) => [...w, titles.get(s.tool) ?? s.tool]);
        },
      },
      wire.current,
      say,
    );
    trimWire(wire.current);
    return { text: t.reply, steps };
  }

  /** The conversation so far as plain turns, for a model that replies freely. */
  const history = (): History =>
    wire.current.filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim() && !m.tool_calls).map((m) => ({ role: m.role, content: m.content }));

  /**
   * What this chat has recorded that is still current: the receipts under earlier replies. The model sees only the
   * words of earlier turns, so it is told these too (Craig, 20 Dec 2026: asked whether it could see the claims just
   * recorded, it found only the one that search happened to bring back).
   */
  const recordedHere = (): Item[] => {
    const current = new Set([...data.claims, ...data.questions].map((r) => String(r.id)));
    return messages.flatMap((m) =>
      (m.steps ?? []).flatMap((s): Item[] => {
        const id = (s.result as Row | undefined)?.id;
        if (s.error || (s.tool !== "add_claim" && s.tool !== "ask_question") || typeof id !== "string" || !current.has(id)) return [];
        return [{ id, kind: s.tool === "ask_question" ? "question" : "claim", text: String(s.args.text ?? "") }];
      }),
    );
  };

  /** A free reply with the context plugged in: looked up before, and anything worth keeping offered after. */
  async function asHarness(say: string): Promise<{ reply: Reply; found: Item[]; kind?: Classified }> {
    setWorking([RECALL]);
    const past = history();
    // What the message does, read with the chat before it: "we will do them" is a decision only beside what "them"
    // was (Craig, 20 Dec 2026: it was recorded as "The group has decided to carry out the actions under discussion").
    // Asked first, so news is acknowledged, and kept for the after-turn hook.
    const kind = await classify(provider!, say, { ...APP_OPTIONS, name: data.info.you?.name }, past).catch(() => undefined);
    // Looked up by what the message means as well as its words: "we will do them" on its own finds nothing.
    const query = kind?.text.trim() && kind.tool !== "answer" ? `${kind.text.trim()} ${say}` : say;
    const found = await recall(notebook, query);
    const h = { context, description: data.info.description ? String(data.info.description) : undefined, name: data.info.you?.name, recorded: recordedHere() };
    // A model behind a server can follow the whole conversation; a small one in the browser copies its last reply if given much.
    const keep = config.kind === "openai" ? SERVER_HISTORY : HISTORY;
    // A small model now and then says nothing: it is asked once more, and never left silent.
    let text = await freeReply(provider!, h, past, say, found, kind ? doesOf(kind.tool) : "other", keep);
    if (!text) text = await freeReply(provider!, h, past, say, found, kind ? doesOf(kind.tool) : "other", keep);
    wire.current.push({ role: "user", content: say }, { role: "assistant", content: text });
    trimWire(wire.current);
    return { reply: { text: text || (found.length ? `I found ${found.length} ${found.length === 1 ? "item" : "items"} in the context on that: open "${RECALL}" below to see ${found.length === 1 ? "it" : "them"}.` : "I don't have anything to add to that yet."), steps: [{ tool: "recall", args: { query }, result: found.map((f) => ({ kind: f.kind, text: f.text })) }] }, found, kind };
  }

  /** A turn with the Ask / Add switch: one short job for the model in the browser. */
  async function asSwitched(say: string, seconds: () => number, as: Mode) {
    // Kept in the conversation like any other turn, so a model chosen later in this chat still has it.
    const said = (text: string) => {
      wire.current.push({ role: "user", content: say }, { role: "assistant", content: text });
      trimWire(wire.current);
    };
    if (as === "ask") {
      setWorking([RECALL]);
      const a = await askTurn(provider!, say, notebook);
      const steps: Step[] = [{ tool: "recall", args: { query: say }, result: a.found.map((f) => ({ kind: f.kind, text: f.text })) }];
      said(a.unanswered ? "The context doesn't answer that yet." : a.reply);
      if (a.unanswered)
        add({
          from: "vine",
          text: a.found.length ? "What the context holds doesn't answer that yet. The closest items are below." : "The context doesn't have anything on that yet.",
          items: a.found,
          steps,
          suggest: { tool: "ask_question", args: { text: say } },
          seconds: seconds(),
        });
      else add({ from: "vine", text: a.reply, items: a.found, steps, seconds: seconds() });
      return;
    }
    setWorking(["Recording it"]);
    const r = await addTurn(provider!, say, notebook, data.info.you?.name);
    if (r.already) {
      said(r.tool === "ask_question" ? "That is already an open question." : "The context already has that.");
      add({ from: "vine", text: r.tool === "ask_question" ? "That is already an open question." : "The context already has that.", items: [r.already], seconds: seconds() });
      return;
    }
    let step: Step;
    try {
      step = { tool: r.tool, args: r.args, result: await vine.call<Row>(context, r.tool, r.args) };
    } catch (e) {
      step = { tool: r.tool, args: r.args, error: String((e as Error)?.message ?? e) };
    }
    const done = step.error ? "That couldn't be recorded." : r.tool === "ask_question" ? "Added to the open questions." : r.target ? `Recorded. ${LINKED[Object.keys(LINKED).find((h) => r.args[h]?.length) ?? ""] ?? "Linked to"}: "${r.target.text}"` : "Recorded.";
    said(step.error ? done : `${done} (${r.tool === "ask_question" ? "Open question" : "Claim"}: "${String(r.args.text ?? "")}")`);
    add({ from: "vine", text: done, steps: [step], seconds: seconds() });
  }

  async function send(text?: string) {
    const say = (text ?? draft).trim();
    if (!say || busy || !loaded) return;
    // The first message of a new chat is what makes it one worth keeping.
    if (!current.current) {
      const id = crypto.randomUUID();
      created.current = Date.now();
      current.current = own.current = id;
      saveView(profile, context, { chat: id });
      onChatId(id);
    }
    if (text === undefined) setDraft("");
    add({ from: "you", text: say });
    setBusy(true);
    setWorking([]);
    const t0 = performance.now();
    const seconds = () => Math.round((performance.now() - t0) / 100) / 10;
    try {
      if (config.kind === "openai" && !noTools.current && spec) {
        try {
          const reply = await asAgent(say, config);
          add({ from: "vine", ...reply, seconds: seconds() });
          return;
        } catch (e) {
          if (!(e instanceof NoTools)) throw e;
          noTools.current = true;
        }
      }
      await provider!.prepare((fraction, note) => setLoading({ value: Math.round(fraction * 100), note }));
      setLoading(undefined);
      if (switched) {
        // A starter, or a view's "ask my agent", is a question whichever way the switch is set.
        await asSwitched(say, seconds, text === undefined ? mode : "ask");
        return;
      }
      const { reply, found, kind } = await asHarness(say);
      const id = add({ from: "vine", ...reply, seconds: seconds(), capturing: true });
      setWorking([]);
      // The after-turn hook: is there something here the group would want kept? It is recorded straight away, as a
      // model with tools would, and its receipt joins the reply: vine holds the write for ten seconds, so it can be undone there.
      try {
        const c = await capture(provider!, say, notebook, found, { ...APP_OPTIONS, name: data.info.you?.name }, kind);
        if (!c) patch(id, (m) => ({ ...m, capturing: false }));
        else {
          let step: Step;
          try {
            step = { tool: c.tool, args: c.args, result: await vine.call<Row>(context, c.tool, c.args) };
          } catch (e) {
            step = { tool: c.tool, args: c.args, error: String((e as Error)?.message ?? e) };
          }
          patch(id, (m) => ({ ...m, capturing: false, steps: [...(m.steps ?? []), step] }));
        }
      } catch {
        patch(id, (m) => ({ ...m, capturing: false }));
      }
    } catch (e) {
      setLoading(undefined);
      // Not the message's fault, and saying it again would only do the same: say what happened, with the way out.
      if (e instanceof GpuLost) add({ from: "vine", text: e.message, failed: true, gpu: true });
      else add({ from: "vine", text: `That didn't work: ${String((e as Error)?.message ?? e)}`, failed: true });
    } finally {
      setBusy(false);
      setWorking([]);
    }
  }

  /** The person said yes to a suggestion: the page makes the call, and its receipt joins the reply. */
  async function record(m: Message) {
    const s = m.suggest!;
    try {
      const made = await vine.call<Row>(context, s.tool, s.args);
      patch(m.id, (x) => ({ ...x, suggest: undefined, steps: [...(x.steps ?? []), { tool: s.tool, args: s.args, result: made }] }));
    } catch (e) {
      patch(m.id, (x) => ({ ...x, suggest: undefined, steps: [...(x.steps ?? []), { tool: s.tool, args: s.args, error: String((e as Error)?.message ?? e) }] }));
    }
  }

  /** vine's own view for a step, where it has one: what an agent's host would show in the chat. */
  const view = (s: Step) => {
    if (s.error) return null;
    const title = titles.get(s.tool) ?? s.tool;
    if (s.tool === "open_view")
      return (
        <div style={{ height: "28rem" }}>
          <Graph vine={vine} context={context} />
        </div>
      );
    if (s.tool === "conflicts" && Array.isArray(s.result) && s.result.length)
      return <Conflicts b={workerBridge(vine, context, viewData(context, s.tool, title, s.args, s.result), { wrap: { tool: s.tool, title }, say: (text) => void send(text) })} />;
    if (s.result && typeof s.result === "object" && "change" in s.result) return <Receipt b={workerBridge(vine, context, viewData(context, s.tool, title, s.args, s.result))} />;
    return null;
  };

  const starters = [data.claims.length ? "What has the group decided so far?" : "What is this context for?", data.questions.length ? "Which questions are still open?" : "What should we find out first?"];
  const harnessed = config.kind !== "openai" || noTools.current;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }} aria-label="Conversation" tabIndex={0} role="log">
        <Column>
          {saveError && <Alert tone="warning">This chat couldn't be saved in this browser: {saveError}</Alert>}
          {loaded && messages.length === 0 && (
            <VStack gap="md" align="center" style={{ paddingBlock: "12vh 2rem", textAlign: "center" }}>
              <HStack gap="xxs" align="center" justify="center">
                <Heading level={2} as="h2">
                  {data.info.you?.name ? `What's on your mind, ${isSillyName(String(data.info.you.name)) ? String(data.info.you.name) : String(data.info.you.name).split(" ")[0]}?` : "What's on your mind?"}
                </Heading>
                <IconButton icon={<EditIcon />} label="Change your name" tooltip variant="ghost" onClick={onEditName} />
              </HStack>
              <Text tone="secondary">
                {switched ? `Ask what ${context} holds, or switch to Add to record a fact, a decision or an open question for the group.` : "Chat as you would anywhere."} {switched ? "" : harnessed ? "Replies draw on what this context holds, and anything worth keeping is recorded for the group to see." : `The assistant reads and records to ${context} as it goes, and every record can be undone.`}
              </Text>
              <HStack gap="xs" wrap justify="center">
                {starters.map((s) => (
                  <Button key={s} variant="secondary" disabled={busy} onClick={() => void send(s)}>
                    {s}
                  </Button>
                ))}
              </HStack>
            </VStack>
          )}
          {messages.map((m) => {
            if (m.from === "you")
              return (
                <HStack key={m.id} justify="end">
                  <Block background="subtle" radius="lg" padding="sm" maxWidth="85%">
                    <Text style={{ whiteSpace: "pre-wrap" }}>{m.text}</Text>
                  </Block>
                </HStack>
              );
            // A reply is plain text on the page, as in Claude's and ChatGPT's chats: no bubble around it.
            return (
              <VStack key={m.id} gap="xs">
                <Text tone={m.failed ? "error" : "primary"} style={{ whiteSpace: "pre-wrap" }}>
                  {m.text}
                </Text>
                {m.gpu && (
                  <HStack>
                    <Button variant="secondary" onClick={onModel}>
                      Choose another way to chat
                    </Button>
                  </HStack>
                )}
                {m.items && m.items.length > 0 && (
                  <VStack gap="xxs">
                    {m.items.slice(0, 8).map((it, i) => (
                      <HStack key={i} gap="xs" align="baseline">
                        <Badge tone="neutral" variant="outline">
                          {it.kind}
                        </Badge>
                        <Text tone="secondary">{it.text}</Text>
                      </HStack>
                    ))}
                  </VStack>
                )}
                {m.suggest && <SuggestionCard s={m.suggest} onRecord={() => record(m)} onDismiss={() => patch(m.id, (x) => ({ ...x, suggest: undefined }))} />}
                {m.capturing && (
                  <Text tone="muted" style={small}>
                    Recording anything worth keeping…
                  </Text>
                )}
                {m.steps && m.steps.length > 0 && (
                  <VStack gap="xxs">
                    {m.steps.map((s, i) => (
                      <ToolStep key={i} step={s} title={titles.get(s.tool) ?? s.tool} view={view(s)} defaultOpen={toolsOpen} />
                    ))}
                  </VStack>
                )}
                {m.seconds !== undefined && (
                  <Text tone="muted" style={small}>
                    {m.seconds} s
                  </Text>
                )}
              </VStack>
            );
          })}
          {busy && !loading && !messages.some((m) => m.capturing) && (
            <VStack gap="xxs">
              {working.map((w, i) => (
                <Text key={i} tone="muted" style={small}>
                  {w}
                </Text>
              ))}
              <Text tone="muted">Thinking…</Text>
            </VStack>
          )}
          <div ref={end} />
        </Column>
      </div>
      <div style={{ paddingInline: "var(--squonk-spacing-md)", paddingBlockEnd: "var(--squonk-spacing-sm)" }}>
        <div style={{ maxWidth: COLUMN, marginInline: "auto" }}>
          <VStack gap="sm">
            {loading && <Progress label="Loading the chat model" value={loading.value} note={loading.note} />}
            <Block bordered radius="lg" padding="xs" background="surface">
              {switched && (
                <HStack gap="xxs" role="group" aria-label="What this message is" style={{ paddingBlockEnd: "var(--squonk-spacing-xxs)" }}>
                  {(["ask", "add"] as const).map((m) => (
                    <Button key={m} variant={mode === m ? "secondary" : "ghost"} aria-pressed={mode === m} disabled={busy} onClick={() => chooseMode(m)} style={small}>
                      {m === "ask" ? "Ask" : "Add"}
                    </Button>
                  ))}
                  <Text tone="muted" style={{ ...small, alignSelf: "center", paddingInlineStart: "var(--squonk-spacing-xs)" }}>
                    {mode === "ask" ? "Answered from the context" : "Saved for the group"}
                  </Text>
                </HStack>
              )}
              <HStack gap="xs" align="end">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Textarea
                    ref={input}
                    aria-label="Message"
                    placeholder={!switched ? `Message ${context}` : mode === "ask" ? `Ask ${context}` : "Add a fact or an open question"}
                    rows={1}
                    autoResize
                    fullWidth
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void send();
                      }
                    }}
                    disabled={!loaded}
                  />
                </div>
                <IconButton icon={<SendIcon />} label="Send" variant="primary" disabled={busy || !loaded || !draft.trim()} onClick={() => void send()} />
              </HStack>
            </Block>
            <HStack gap="sm" justify="center" align="center" wrap>
              {/* The model in use is a button, where it is said: one press changes it. */}
              <Button variant="secondary" aria-label={`Chat model: ${provider.label}. Change it`} onClick={onModel}>
                <ChatIcon /> {provider.label} <ChevronDownIcon />
              </Button>
              {/* With the switch, the line beside it says what each does. */}
              {!switched && (
                <Text tone="muted" style={small}>
                  {harnessed ? "Replies freely, records what is worth keeping" : "Reads and records in this context"}
                </Text>
              )}
              {config.kind === "webllm" && (
                <LinkButton style={small} onClick={onModel}>
                  <KeyIcon /> Add your own model's key for better replies
                </LinkButton>
              )}
              <IconButton
                icon={toolsOpen ? <VisibleIcon /> : <HiddenIcon />}
                label={toolsOpen ? "Tool calls open: close them" : "Tool calls closed: open them"}
                tooltip
                variant="ghost"
                onClick={() => {
                  const next = !toolsOpen;
                  setToolsOpen(next);
                  try {
                    localStorage.setItem(TOOLS_OPEN_KEY, next ? "1" : "0");
                  } catch {
                    // Not kept: the choice holds for this visit.
                  }
                }}
              />
            </HStack>
          </VStack>
        </div>
      </div>
    </div>
  );
}

/** The conversation's reading column, centred in whatever room the shell gives it. */
function Column({ children, centred = false }: { children: ReactNode; /** For a lone message with nothing above it: in the middle of the space, not at its top edge. */ centred?: boolean }) {
  return (
    <div style={{ maxWidth: COLUMN, marginInline: "auto", padding: "var(--squonk-spacing-lg) var(--squonk-spacing-md)", ...(centred ? { minHeight: "100%", boxSizing: "border-box", display: "flex", flexDirection: "column", justifyContent: "center", paddingBlockEnd: "12vh" } : {}) }}>
      <VStack gap="lg">{children}</VStack>
    </div>
  );
}
