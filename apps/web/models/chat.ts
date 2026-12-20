// One chat turn, cut into decisions a small model can make one at a time.
// The page does everything that isn't a judgement: searching, and limiting
// ids to real ones.
//
//   1. What kind of message is this?   (one of six, plus its text)
//   2. For a new fact: the page searches, and asks whether the fact answers,
//      replaces or supports the closest item found.
//   3. For a question: the page searches, and the model answers from the results,
//      or says they don't answer it.
//
// Search always returns something, and a small model given six items of which
// one matters loses its way (see README.md). So the page hands it at most three,
// and none that the reranker scored as having nothing to do with the query.
//
// The model never writes to the context. It says what it would do, and the
// page makes the tool call, so a wrong guess is one undo away (vine holds a
// write for ten seconds before it leaves this browser).
import type { Ask, ChatProvider, Row } from "./provider.js";

export interface Item {
  id: string;
  kind: "claim" | "question";
  text: string;
  /** The reranker's score against the query, when the reranker ran. */
  rerank?: number;
}
export interface Notebook {
  search(query: string): Promise<Item[]>;
}
/** Rows from vine's search, as the chat's items. */
export const asItems = (rows: Row[]): Item[] =>
  rows.map((r) => ({ id: String(r.id), kind: r.kind === "question" ? "question" : "claim", text: String(r.text), ...(typeof r.rerank === "number" ? { rerank: r.rerank } : {}) }));
export type Tool = "search" | "add_claim" | "ask_question" | "beliefs" | "review" | "answer";
/** What a turn decided: the tool call to make, and what to say back. */
export interface Turn {
  tool: Tool;
  args: Row;
  reply?: string;
  /** What was found, for a search. */
  found?: Item[];
  /** For a search: nothing in the notebook answers it. The page offers to add it to the open questions. */
  unanswered?: boolean;
  /** The model calls made, with their time. */
  steps: { step: string; ms: number; raw: string }[];
}

const KINDS = {
  "look it up in the notebook": "search",
  "keep it as a fact": "add_claim",
  "add it to the open questions": "ask_question",
  "list everything the group believes": "beliefs",
  "show what is shaky or needs checking": "review",
  "just reply": "answer",
} as const;
type Kind = keyof typeof KINDS;

const KIND_PROMPT = `You are the assistant in a group's shared notebook. The group records what it knows as claims, and what it still needs to find out as open questions.

Decide what to do with the person's message, and write its text.

What to do:
- "look it up in the notebook": they ask YOU a question about a topic. Text: a short search query.
- "keep it as a fact": they tell you something that is true or decided, as news or a note. Text: that fact as one full sentence that stands alone, without "note that" or "record this".
- "add it to the open questions": they say something is not known or not settled yet, or they give a question to put on the list. They need not ask you to do anything. Text: the question.
- "list everything the group believes": they ask to see or hear everything the group believes or has settled. Text: empty.
- "show what is shaky or needs checking": they ask what to double-check or not to trust. Text: empty.
- "just reply": a greeting, thanks, or something about you, the assistant: who you are, what you can do, how to use you. Text: a short friendly reply.

Rules:
- A statement that something is unknown ("we don't know…", "nobody has worked out…") is not a fact to keep and not something to look up. Add it to the open questions.
- "Do we know X?" asks you to look X up. "We don't know X" says X is unknown.
- When the message is about "you", just reply: the notebook holds nothing about the assistant.`;
const KIND_EXAMPLES: [string, { kind: Kind; text: string }][] = [
  // A small model leans on the last examples it read, so the commonest kinds (a lookup, a fact) come last.
  ["Do we know when the lease ends?", { kind: "look it up in the notebook", text: "lease end date" }],
  ["We don't know when the lease ends.", { kind: "add it to the open questions", text: "When does the lease end?" }],
  ["Just so you know, the lease ends on 30 June.", { kind: "keep it as a fact", text: "The lease ends on 30 June." }],
  ["No idea who holds the spare key. Can we put that on the list?", { kind: "add it to the open questions", text: "Who holds the spare key?" }],
  ["List all our current beliefs.", { kind: "list everything the group believes", text: "" }],
  ["Which of our claims look weak?", { kind: "show what is shaky or needs checking", text: "" }],
  ["Cheers!", { kind: "just reply", text: "You're welcome." }],
  ["What can you do?", { kind: "just reply", text: "I can look up what the group knows, record a fact or a decision, and add an open question." }],
  ["It's settled, we renew for two years.", { kind: "keep it as a fact", text: "We renew the lease for two years." }],
  ["We still haven't worked out who locks up.", { kind: "add it to the open questions", text: "Who locks up?" }],
  ["FYI, the plumber is coming on Thursday.", { kind: "keep it as a fact", text: "The plumber is coming on Thursday." }],
  ["Open question: is the deposit refundable?", { kind: "add it to the open questions", text: "Is the deposit refundable?" }],
  ["How much is the rent?", { kind: "look it up in the notebook", text: "rent amount" }],
  ["Maya has the meter key now.", { kind: "keep it as a fact", text: "Maya has the meter key." }],
  ["Who is our landlord?", { kind: "look it up in the notebook", text: "landlord" }],
  ["The boiler failed its inspection yesterday.", { kind: "keep it as a fact", text: "The boiler failed its inspection yesterday." }],
];

// A first, coarser decision for small models: what the message does. See README.md for what it bought.
const STAGE_PROMPT = `You are the assistant in a group's shared notebook. Say what the person's message DOES. Pick one:

- "tells": it states something as true or decided (a fact, an update, a decision, news). It is a statement, not a request.
- "asks": it asks a question that the notebook's contents might answer.
- "unknown": it says nobody knows something, or asks for something to be added to the list of open questions.
- "other": anything else: a greeting, thanks, a question about you, or a request to list everything or to show what is doubtful.`;
const STAGE_EXAMPLES: [string, Row][] = [
  ["The person says: Just so you know, the lease ends on 30 June.", { does: "tells" }],
  ["The person says: Do we know when the lease ends?", { does: "asks" }],
  ["The person says: No idea who holds the spare key. Can we put that on the list?", { does: "unknown" }],
  ["The person says: Cheers!", { does: "other" }],
  ["The person says: It's settled, we renew for two years.", { does: "tells" }],
  ["The person says: List all our current beliefs.", { does: "other" }],
  ["The person says: Who is our landlord?", { does: "asks" }],
  ["The person says: The boiler failed its inspection yesterday.", { does: "tells" }],
];
const STAGE_KINDS: Record<string, Kind[]> = {
  tells: ["keep it as a fact"],
  asks: ["look it up in the notebook"],
  unknown: ["add it to the open questions"],
  other: ["list everything the group believes", "show what is shaky or needs checking", "just reply"],
};

const LINK_PROMPT = `The person told the group a NEW FACT. Below is the ITEM in the group's notebook that search found closest to it. Decide how the new fact relates to that item:

- "answers": the item is an open question and the new fact answers it.
- "replaces": the item is an older claim about the same thing, and the new fact is the up-to-date version of it: a new date, price, person or plan.
- "supports": the item is a claim and the new fact is evidence for it.
- "none": the new fact is about something else.`;
const LINK_EXAMPLES: [string, Row][] = [
  ["New fact: The lease ends on 30 June.\nItem: (question) When does the lease end?", { how: "answers" }],
  ["New fact: The rent has gone up to 1,350 a month.\nItem: (claim) The rent is 1,200 a month.", { how: "replaces" }],
  ["New fact: The kitchen tap is dripping.\nItem: (claim) The rent is 1,200 a month.", { how: "none" }],
  ["New fact: The landlord confirmed the boiler passed its inspection.\nItem: (claim) The flat is safe to live in.", { how: "supports" }],
  ["New fact: The move-in date has slipped to 12 July.\nItem: (claim) The move-in date is 5 July.", { how: "replaces" }],
  ["New fact: The electrician comes on Tuesday.\nItem: (question) Who holds the spare key?", { how: "none" }],
  ["New fact: Ana holds the spare key.\nItem: (question) Who holds the spare key?", { how: "answers" }],
];

// A fact or question is read by everyone in the group, and by their agents: "I" there says nothing about who.
// Its own short step, only for a text that speaks in the first person, so the first step's prompt stays as it was measured.
const NAME_PROMPT = `A person wrote the SENTENCE about themselves. It goes into a notebook that other people read, so rewrite it to use the person's name instead of "I" and "me". Write "my" as the person's name with 's, or as "the" or "their". Leave no "I", "me" or "my" in it. Change nothing else, and keep "we" and "our" as they are.`;
const NAME_EXAMPLES: [string, Row][] = [
  ["Person: Maya\nSentence: I am excited about the trip.", { text: "Maya is excited about the trip." }],
  ["Person: Tom\nSentence: The landlord told me the rent is going up.", { text: "The landlord told Tom the rent is going up." }],
  ["Person: Ana\nSentence: My bike was stolen last night.", { text: "Ana's bike was stolen last night." }],
  ["Person: Sam\nSentence: I think we should renew the lease.", { text: "Sam thinks we should renew the lease." }],
  ["Person: Priya\nSentence: I'm on my way to the viewing.", { text: "Priya is on the way to the viewing." }],
  ["Person: Jo\nSentence: I have booked my flights.", { text: "Jo has booked their flights." }],
  ["Person: Lee\nSentence: When do I get my deposit back?", { text: "When does Lee get the deposit back?" }],
];
/** A text that speaks as its writer: "I", "I'm", "me", "my", "mine", "myself". */
export const FIRST_PERSON = /(^|[^\p{L}\p{N}_])(I|I['’](m|ve|ll|d)|me|my|mine|myself)(?![\p{L}\p{N}_])/u;

/** The naming step's ask: the text with the person's name where it said "I". */
export function nameAsk(text: string, name: string): Ask {
  const schema = { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false };
  return { system: NAME_PROMPT, examples: NAME_EXAMPLES, user: `Person: ${name}\nSentence: ${text}`, schema, maxTokens: 120 };
}

const ANSWER_PROMPT = `Answer the person's question in one or two short sentences, using ONLY the notebook items given. If the items don't answer it, say the notebook doesn't have that yet. Don't add anything that isn't in the items.`;

/** The reranker's score for a text that has nothing to do with the query sits near -11; one that bears on it, above this. */
const UNRELATED = -10;
/** What the model is shown of a search: the first few results, without those the reranker scored as unrelated. */
const worthReading = (items: Item[], most: number) => items.filter((i) => i.rerank === undefined || i.rerank > UNRELATED).slice(0, most);

/** The answer step saying the items don't answer the question, in the ways the small models put it. */
export const NO_ANSWER = /\b(doesn['’]t|does not|don['’]t|do not|didn['’]t|did not|cannot|can['’]t|not) (have|say|answer|contain|mention|include|provide|specify|find)|\bno (specific |clear |direct )?(answer|information|mention)|\bnot (in|answered|mentioned|specified|stated)\b/i;

const words = (s: string) => new Set(s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean));
/** Words that say nothing about what a text is about. */
const FILLER = new Set(
  "the a an and or but of to in on at by for from with about into over as is are was were be been being has have had do does did will would can could should may might must not no yes it its this that these those there here we our us you your they their them he his she her i me my who what when where which why how all any some more most also just now then than so very up out has gone got get".split(" "),
);
/** What a text is about, roughly: its words that carry meaning, cut to a rough stem ("ends" and "end", "leases" and "lease" are one). */
const subject = (s: string) =>
  new Set(
    [...words(s)]
      .filter((w) => /\p{L}/u.test(w) && w.length > 2 && !FILLER.has(w))
      .map((w) => w.replace(/(ing|ed|es|s)$/, (m, _e, i) => (i >= 3 ? "" : m)).slice(0, 6)),
  );
/** Two texts that share at least one word that carries meaning: they may be about the same thing. */
export function sharesSubject(a: string, b: string): boolean {
  const x = subject(a);
  return [...subject(b)].some((w) => x.has(w));
}

/** Two texts that say the same thing in nearly the same words: four fifths of the words of each are in the other. */
export function sameWords(a: string, b: string): boolean {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return false;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / x.size >= 0.8 && shared / y.size >= 0.8;
}

/** How the first step is put to the model. The defaults are what scored best on prompts the loop was not tuned on. */
export interface TurnOptions {
  /** Put "The person says: " before the message. */
  frame?: boolean;
  /** Decide first what the message does (tells, asks, unknown, other), then which kind. One more model call. */
  staged?: boolean;
  /** Have the model say in a few words what the message does before it names the kind. */
  reason?: boolean;
  /** Who is writing, as the context's members know them. Given, a recorded text that says "I" names them instead. */
  name?: string;
}

/**
 * What the app uses, and what the chat test scores: the message framed as "The person says: …",
 * and the reason asked for before the kind. See apps/web/README.md.
 */
export const APP_OPTIONS: TurnOptions = { frame: true, reason: true };
/** How many results the app asks search for on a turn. */
export const SEARCH_LIMIT = 6;

const REASONS: Record<Kind, string> = {
  "look it up in the notebook": "It asks about a topic the notebook might cover.",
  "keep it as a fact": "It is a statement: it tells us something that is true or decided.",
  "add it to the open questions": "It says something is not known yet.",
  "list everything the group believes": "It asks to see everything.",
  "show what is shaky or needs checking": "It asks what is doubtful.",
  "just reply": "It is about the assistant, or it is a greeting or thanks.",
};

async function ask(model: ChatProvider, steps: Turn["steps"], step: string, a: Parameters<ChatProvider["complete"]>[0]): Promise<string> {
  const t0 = performance.now();
  const raw = await model.complete(a);
  steps.push({ step, ms: Math.round(performance.now() - t0), raw });
  return raw;
}

/** The chat so far, oldest first: what a message like "we will do them" points back to. */
export type Earlier = { role: "user" | "assistant"; content: string }[];
/** How much of the chat the first step reads before the message: enough to know what "those" or "it" are. */
export const EARLIER_TURNS = 6;
/** The earlier messages as the first step reads them, each cut short so a long reply doesn't crowd out the message. */
export function earlierText(earlier: Earlier): string {
  const cut = (s: string) => {
    const one = s.replace(/\s+/g, " ").trim();
    return one.length > 400 ? `${one.slice(0, 399)}…` : one;
  };
  return earlier
    .slice(-EARLIER_TURNS)
    .map((m) => `${m.role === "user" ? "Person" : "Assistant"}: ${cut(m.content)}`)
    .join("\n");
}
const EARLIER_RULE = `Earlier messages in the chat may come before the person's message. Read them only to know what the message points back to ("those", "them", "it", "that idea"). Decide about the person's latest message alone, and write its text so that it says what it points back to and stands alone, without "those" or "them".`;
// Given only with earlier messages, so the first step without them stays as it was measured.
const EARLIER_EXAMPLES: [string, { kind: Kind; text: string }][] = [
  [
    "Earlier in the chat:\nPerson: I think we should paint the hall green, and fix the gate before winter.\nAssistant: Green would brighten the hall, and a gate is easier to fix before the ground freezes.\n\nThe person says: Agreed, we'll do both.",
    { kind: "keep it as a fact", text: "We will paint the hall green and fix the gate before winter." },
  ],
  ["Earlier in the chat:\nPerson: The lease ends on 30 June.\nAssistant: Noted: the lease ends on 30 June.\n\nThe person says: Do we know who signed it?", { kind: "look it up in the notebook", text: "who signed the lease" }],
];

/** The first step's ask: what kind of message this is, and its text. Exported for the chat test's timing probe. */
export function kindAsk(say: string, o: TurnOptions = {}, kinds = Object.keys(KINDS) as Kind[], earlier: Earlier = []): Ask {
  const before = earlier.filter((m) => m.content.trim()).length ? `Earlier in the chat:\n${earlierText(earlier.filter((m) => m.content.trim()))}\n\n` : "";
  const framed = (s: string) => (before ? `${before}The person says: ${s}` : o.frame || o.staged ? `The person says: ${s}` : s);
  // With `reason`, the reason comes first in the reply, so the kind is chosen after it is written.
  const schema = {
    type: "object",
    properties: { ...(o.reason ? { reason: { type: "string" } } : {}), kind: { enum: kinds }, text: { type: "string" } },
    required: [...(o.reason ? ["reason"] : []), "kind", "text"],
    additionalProperties: false,
  };
  const plain = (s: string) => (o.frame || o.staged || before ? `The person says: ${s}` : s);
  const shown = (u: string, a: { kind: Kind; text: string }) => [u, o.reason ? { reason: REASONS[a.kind], ...a } : a] as [string, Row];
  // The worked examples are single messages, as they were measured; with earlier messages, two that point back go first.
  const examples = [
    ...(before ? EARLIER_EXAMPLES.filter(([, a]) => kinds.includes(a.kind)).map(([u, a]) => shown(u, a)) : []),
    ...KIND_EXAMPLES.filter(([, a]) => kinds.includes(a.kind)).map(([u, a]) => shown(plain(u), a)),
  ];
  const system = KIND_PROMPT + (before ? `\n\n${EARLIER_RULE}` : "") + (o.reason ? "\n\nFirst give the reason in a few words: what the message does. Then what to do." : "");
  return { system, examples, user: framed(say), schema, maxTokens: o.reason ? 160 : 120 };
}

/** The link step's ask: how a new fact relates to the one closest item. */
export function linkAsk(fact: string, target: Item): Ask {
  const schema = { type: "object", properties: { how: { enum: ["none", "answers", "replaces", "supports"] } }, required: ["how"], additionalProperties: false };
  return { system: LINK_PROMPT, examples: LINK_EXAMPLES, user: `New fact: ${fact}\nItem: (${target.kind}) ${target.text}`, schema, maxTokens: 20 };
}

export async function turn(model: ChatProvider, say: string, notebook: Notebook, o: TurnOptions = {}): Promise<Turn> {
  const steps: Turn["steps"] = [];
  const framed = (s: string) => (o.frame || o.staged ? `The person says: ${s}` : s);
  let kinds = Object.keys(KINDS) as Kind[];
  if (o.staged) {
    const schema = { type: "object", properties: { does: { enum: Object.keys(STAGE_KINDS) } }, required: ["does"], additionalProperties: false };
    const stage = JSON.parse(await ask(model, steps, "does", { system: STAGE_PROMPT, examples: STAGE_EXAMPLES, user: framed(say), schema, maxTokens: 20 })) as { does: string };
    kinds = STAGE_KINDS[stage.does] ?? kinds;
  }
  const k = JSON.parse(await ask(model, steps, "kind", kindAsk(say, o, kinds))) as { kind: Kind; text: string };
  let tool: Tool = KINDS[k.kind] ?? "answer";
  // A text that ends in a question mark states nothing: a small model that calls it a fact is overruled,
  // and it goes the way of a question (searched for first, below).
  if (tool === "add_claim" && /[?？]\s*$/.test(k.text)) tool = "ask_question";

  if (tool === "beliefs" || tool === "review") return { tool, args: {}, steps };
  if (tool === "answer") return { tool, args: { text: k.text }, reply: k.text, steps };

  if (tool === "add_claim" || tool === "ask_question") k.text = await nameIt(model, steps, k.text, o.name);
  const answerFrom = async (found: Item[]) => {
    const items = found.map((f, i) => `${i + 1}. (${f.kind}) ${f.text}`).join("\n");
    return (await ask(model, steps, "answer", { system: ANSWER_PROMPT, user: `Notebook items:\n${items}\n\nQuestion: ${say}`, maxTokens: 100 })).trim();
  };

  // Nothing is added to the open questions unread: the notebook is searched first, by the page and not on the
  // model's say-so. A small model takes a question the notebook answers for one to record; and a question that
  // is already open shouldn't be opened twice.
  if (tool === "ask_question") {
    const found = worthReading(await notebook.search(k.text), 3);
    const open = found.find((f) => f.kind === "question" && sameWords(f.text, k.text));
    if (open) return { tool: "search", args: { query: k.text }, reply: "That is already an open question.", found: [open], steps };
    if (found.length) {
      const reply = await answerFrom(found);
      if (!NO_ANSWER.test(reply)) return { tool: "search", args: { query: k.text }, reply, found, steps };
    }
    return { tool, args: { text: k.text }, steps };
  }

  if (tool === "search") {
    const found = worthReading(await notebook.search(`${k.text} ${say}`), 3);
    // Nothing that bears on it: there is nothing for the model to read.
    if (!found.length) return { tool, args: { query: k.text }, reply: "", found, unanswered: true, steps };
    return { tool, args: { query: k.text }, reply: await answerFrom(found), found, steps };
  }

  const { args, related } = await linkIt(model, steps, k.text, notebook);
  return { tool, args, found: related, steps };
}

/** What is recorded is read by others: "I am on the train" becomes "Craig is on the train". */
async function nameIt(model: ChatProvider, steps: Turn["steps"], text: string, name?: string): Promise<string> {
  if (!name?.trim() || !FIRST_PERSON.test(text)) return text;
  try {
    const named = String((JSON.parse(await ask(model, steps, "name", nameAsk(text, name.trim()))) as { text?: unknown }).text ?? "").trim();
    // Kept only if it did what was asked: it names the person, no "I" or "my" is left, and it is still about the same length.
    if (named.includes(name.trim()) && !FIRST_PERSON.test(named) && named.length < text.length * 2 + name.length) return named;
  } catch {
    // The text stays as the person wrote it.
  }
  return text;
}

/**
 * A new fact: is it the answer to, the newer version of, or evidence for, the closest thing already there?
 * One item, not a list: choosing among several is where a small model went wrong.
 *
 * Search always returns something: in a context of one claim, that claim is the closest to every new fact.
 * So the page asks only about an item that bears on the fact (the reranker says so, or, with no reranker
 * score, the two share a word that carries meaning), and lets a fact replace a claim only when they share
 * one: replacing takes the old claim out of the current ones, and a small model says "replaces" too readily.
 */
async function linkIt(model: ChatProvider, steps: Turn["steps"], text: string, notebook: Notebook): Promise<{ args: Row; related: Item[] }> {
  const related = worthReading(await notebook.search(text), 1);
  const args: Row = { text };
  const target = related[0];
  const shared = target ? sharesSubject(text, target.text) : false;
  if (target && (target.rerank !== undefined || shared)) {
    const l = JSON.parse(await ask(model, steps, "link", linkAsk(text, target))) as { how: string };
    // The page holds the line the model can't cross: only a question can be answered, only a claim replaced or supported.
    const fits = l.how !== "none" && (l.how === "answers") === (target.kind === "question") && (l.how !== "replaces" || shared);
    if (fits) args[l.how] = [target.id];
  }
  return { args, related };
}

/** Something a message said that the group may want kept: offered to the person, never recorded by itself. */
export interface Capture {
  tool: "add_claim" | "ask_question";
  args: Row;
  /** The item a new fact was linked to, when it was. */
  target?: Item;
  steps: Turn["steps"];
}

/**
 * The after-turn hook for a model that replies freely (harness.ts): the first step's measured question (what does
 * this message do?) and, for a fact or an unknown, the same naming and linking steps as `turn`. A question the
 * context had nothing on (`related` is what the before-turn hook found) is offered as an open question.
 */
export async function capture(model: ChatProvider, say: string, notebook: Notebook, related: Item[], o: TurnOptions = APP_OPTIONS, k?: Classified): Promise<Capture | undefined> {
  const steps: Turn["steps"] = [...(k?.steps ?? [])];
  const c = k ?? (await classify(model, say, o));
  if (c.tool === "search") return worthReading(related, 1).length ? undefined : { tool: "ask_question", args: { text: say.trim() }, steps };
  if ((c.tool !== "add_claim" && c.tool !== "ask_question") || !c.text.trim()) return undefined;
  const text = await nameIt(model, steps, c.text.trim(), o.name);
  if (c.tool === "ask_question") {
    // A question already open isn't offered twice (as in turn()).
    if (worthReading(related, 3).some((r) => r.kind === "question" && sameWords(r.text, text))) return undefined;
    return { tool: c.tool, args: { text }, steps };
  }
  const { args, related: near } = await linkIt(model, steps, text, notebook);
  // Already there, word for word: nothing to offer.
  const same = (a: string) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (near[0]?.kind === "claim" && same(near[0].text) === same(text)) return undefined;
  const how = ["answers", "replaces", "supports"].find((h) => args[h]?.length);
  return { tool: c.tool, args, target: how ? near[0] : undefined, steps };
}

/** What a message does, by the measured first step alone: the harness asks it before the reply, so a reply to news acknowledges it. */
export interface Classified {
  tool: Tool;
  text: string;
  steps: Turn["steps"];
}
export async function classify(model: ChatProvider, say: string, o: TurnOptions = APP_OPTIONS, earlier: Earlier = []): Promise<Classified> {
  const steps: Turn["steps"] = [];
  const k = JSON.parse(await ask(model, steps, "kind", kindAsk(say, o, undefined, earlier))) as { kind: Kind; text: string };
  const text = String(k.text ?? "");
  let tool: Tool = KINDS[k.kind] ?? "answer";
  // A text that ends in a question mark states nothing (as in turn()).
  if (tool === "add_claim" && /[?？]\s*$/.test(text)) tool = "ask_question";
  return { tool, text, steps };
}

/** The before-turn hook's filter: what search found that bears on the message, at most `most`. */
export const bearing = (items: Item[], most: number) => worthReading(items, most);

// ---- Ask / Add: the browser model with one short job a message ---------------
//
// A small model in the browser (SmolLM2 360M) goes wrong most on the first step: telling a question or a
// greeting from a fact (12 of 20 right on the held-out set). It is also slow on a phone, where the free chat
// took three to five model calls a message. So with a browser model the person says which it is, with the
// Ask / Add switch under the chat, and the model is given one short job: answer from what the context holds,
// or tidy a note to be recorded. Nothing is classified.

/** What the person said a message is, with the switch: a question to the context, or something to record. */
export type Mode = "ask" | "add";

/** An answer to an Ask: what search found, and the model's words on it. */
export interface Asked {
  reply: string;
  found: Item[];
  /** Nothing in the context answers it: the page offers to add it to the open questions. */
  unanswered: boolean;
  steps: Turn["steps"];
}

/** Ask: search the context, and have the model answer from the three items that bear on it most (one call). */
export async function askTurn(model: ChatProvider, say: string, notebook: Notebook): Promise<Asked> {
  const steps: Turn["steps"] = [];
  const found = worthReading(await notebook.search(say), 3);
  if (!found.length) return { reply: "", found, unanswered: true, steps };
  const items = found.map((f, i) => `${i + 1}. (${f.kind}) ${f.text}`).join("\n");
  const reply = (await ask(model, steps, "answer", { system: ANSWER_PROMPT, user: `Notebook items:\n${items}\n\nQuestion: ${say}`, maxTokens: 100 })).trim();
  return NO_ANSWER.test(reply) || !reply ? { reply: "", found, unanswered: true, steps } : { reply, found, unanswered: false, steps };
}

/** A note that says something isn't known, or ends in a question mark, goes in as an open question; anything else as a claim. */
export const isOpenQuestion = (text: string): boolean =>
  /[?？]\s*$/.test(text) || /^\s*(open question:|question:|(we|i)\s+(still\s+)?(don['’]?t|do not|haven['’]?t)\s+(know|worked out|decided|settled)|not sure\b|no idea\b|nobody knows\b|no one knows\b|it['’]?s (still )?unclear\b|unclear\b|tbd\b)/i.test(text);

/** What an Add records, or that it is already there. */
export interface Added extends Capture {
  /** It is already in the context, word for word (a claim) or in nearly the same words (an open question). */
  already?: Item;
}

/**
 * Add: record the note. Whether it is a claim or an open question is the page's rule (`isOpenQuestion`), not the
 * model's. The model only names the person in place of "I" (when the note says I, me or my) and says how a new
 * fact relates to the one closest item, when there is one: the same short steps the free chat used, each a
 * small JSON reply.
 */
export async function addTurn(model: ChatProvider, say: string, notebook: Notebook, name?: string): Promise<Added> {
  const steps: Turn["steps"] = [];
  const bare = say.trim().replace(/^(open question|question)\s*:\s*/i, "");
  const typed = bare.charAt(0).toUpperCase() + bare.slice(1);
  const text = await nameIt(model, steps, typed, name);
  if (isOpenQuestion(say)) {
    const near = worthReading(await notebook.search(text), 3);
    const open = near.find((r) => r.kind === "question" && sameWords(r.text, text));
    return { tool: "ask_question", args: { text }, steps, ...(open ? { already: open } : {}) };
  }
  const { args, related } = await linkIt(model, steps, text, notebook);
  const same = (a: string) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const already = related[0]?.kind === "claim" && same(related[0].text) === same(text) ? related[0] : undefined;
  const how = ["answers", "replaces", "supports"].find((h) => args[h]?.length);
  return { tool: "add_claim", args, target: how ? related[0] : undefined, steps, ...(already ? { already } : {}) };
}
