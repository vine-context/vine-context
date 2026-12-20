// The chat's naming step, and the line under a progress bar. From the repo root:
//   npx vitest run --config apps/web/vitest.config.ts
import { describe, expect, it } from "vitest";
import { tidyNote } from "./app/progress-note.js";
import { addTurn, askTurn, classify, FIRST_PERSON, kindAsk, isOpenQuestion, NO_ANSWER, sameWords, sharesSubject, turn, type Item } from "./models/chat.js";
import { freeReply, harnessSystem, repeats, unlooped, type History } from "./models/harness.js";
import type { Ask, ChatProvider } from "./models/provider.js";

/** A model that answers each step from a script, and keeps what it was asked. */
function scripted(answers: Record<string, unknown>): ChatProvider & { asked: Ask[] } {
  const asked: Ask[] = [];
  return {
    label: "scripted",
    asked,
    prepare: async () => undefined,
    complete: async (a) => {
      asked.push(a);
      // The answer step is the one that replies in plain words.
      if (a.user.startsWith("Notebook items:")) return String(answers.answer);
      const step = a.user.startsWith("Person: ") ? "name" : a.user.startsWith("New fact: ") ? "link" : "kind";
      return JSON.stringify(answers[step]);
    },
  };
}
const empty = { search: async () => [] };

describe("a recorded text that says I", () => {
  it("is found by its first-person words, and not by words that only contain them", () => {
    for (const s of ["I am excited about Christmas!", "I'm on my way", "The landlord told me.", "It is mine", "my bike"]) expect(FIRST_PERSON.test(s), s).toBe(true);
    for (const s of ["The meeting is in Miami.", "Maya has the meter key.", "We renew in June.", "Is the deposit refundable?", "The time is 3pm"]) expect(FIRST_PERSON.test(s), s).toBe(false);
  });

  it("names the person when their name is known", async () => {
    const model = scripted({ kind: { kind: "keep it as a fact", text: "I am excited about Christmas!" }, name: { text: "Craig is excited about Christmas!" } });
    const t = await turn(model, "I am excited about Christmas!", empty, { name: "Craig" });
    expect(t.tool).toBe("add_claim");
    expect(t.args.text).toBe("Craig is excited about Christmas!");
    expect(model.asked.at(-1)!.user).toBe("Person: Craig\nSentence: I am excited about Christmas!");
  });

  it("names the person in a question too", async () => {
    const model = scripted({ kind: { kind: "add it to the open questions", text: "When do I get my deposit back?" }, name: { text: "When does Craig get the deposit back?" } });
    expect((await turn(model, "No idea when I get my deposit back", empty, { name: "Craig" })).args.text).toBe("When does Craig get the deposit back?");
  });

  it("is left alone with no name, and when there is no I in it", async () => {
    const noName = scripted({ kind: { kind: "keep it as a fact", text: "I am excited." } });
    expect((await turn(noName, "I am excited.", empty)).args.text).toBe("I am excited.");
    expect(noName.asked).toHaveLength(1);
    const noI = scripted({ kind: { kind: "keep it as a fact", text: "The lease ends on 30 June." } });
    expect((await turn(noI, "The lease ends on 30 June.", empty, { name: "Craig" })).args.text).toBe("The lease ends on 30 June.");
    expect(noI.asked).toHaveLength(1);
  });

  it("keeps the person's words when the rewrite doesn't name them or isn't JSON", async () => {
    const wrong = scripted({ kind: { kind: "keep it as a fact", text: "I am excited." }, name: { text: "Someone is excited." } });
    expect((await turn(wrong, "I am excited.", empty, { name: "Craig" })).args.text).toBe("I am excited.");
    const half = scripted({ kind: { kind: "keep it as a fact", text: "I'm on my way." }, name: { text: "Craig is on my way." } });
    expect((await turn(half, "I'm on my way.", empty, { name: "Craig" })).args.text).toBe("I'm on my way.");
    const broken = scripted({ kind: { kind: "keep it as a fact", text: "I am excited." }, name: undefined });
    expect((await turn(broken, "I am excited.", empty, { name: "Craig" })).args.text).toBe("I am excited.");
  });
});

describe("a question the model wants to record", () => {
  const asQuestion = (text: string) => ({ kind: "add it to the open questions", text });
  const holds = (...items: Item[]) => {
    const asked: string[] = [];
    return { asked, search: async (q: string) => (asked.push(q), items) };
  };
  const due: Item = { id: "c_1", kind: "claim", text: "Entries close on Fri 11 Dec 2026.", rerank: 4 };

  it("is answered instead, when the notebook answers it", async () => {
    const model = scripted({ kind: asQuestion("When is the submission due?"), answer: "It is due on Fri 11 Dec 2026." });
    const notebook = holds(due);
    const t = await turn(model, "When is the submission due?", notebook);
    expect(t.tool).toBe("search");
    expect(t.reply).toBe("It is due on Fri 11 Dec 2026.");
    expect(t.found).toEqual([due]);
    expect(notebook.asked).toEqual(["When is the submission due?"]);
  });

  it("is recorded when what was found doesn't answer it", async () => {
    const model = scripted({ kind: asQuestion("Who pays for the venue?"), answer: "The notebook doesn't have that yet." });
    const t = await turn(model, "Who pays for the venue?", holds(due));
    expect(t.tool).toBe("ask_question");
    expect(t.args.text).toBe("Who pays for the venue?");
  });

  it("is recorded without asking the model again when nothing bears on it", async () => {
    const model = scripted({ kind: asQuestion("Who pays for the venue?") });
    const t = await turn(model, "Who pays for the venue?", holds({ ...due, rerank: -11.2 }));
    expect(t.tool).toBe("ask_question");
    expect(model.asked).toHaveLength(1);
  });

  it("is not opened twice", async () => {
    const open: Item = { id: "q_1", kind: "question", text: "Who pays for the venue?", rerank: 9 };
    const model = scripted({ kind: asQuestion("who pays for the venue") });
    const t = await turn(model, "who pays for the venue", holds(due, open));
    expect(t.tool).toBe("search");
    expect(t.found).toEqual([open]);
    expect(t.reply).toMatch(/already an open question/);
    expect(model.asked).toHaveLength(1);
  });

  it("is not kept as a fact when the model calls it one", async () => {
    const model = scripted({ kind: { kind: "keep it as a fact", text: "Who will record the demo video?" } });
    const t = await turn(model, "Add to the open questions: who will record the demo video?", empty);
    expect(t.tool).toBe("ask_question");
    expect(t.args).toEqual({ text: "Who will record the demo video?" });
    // No link step: a question is not linked as a fact is.
    expect(model.asked).toHaveLength(1);
  });

  it("is answered, not kept as a fact, when the notebook answers it", async () => {
    const model = scripted({ kind: { kind: "keep it as a fact", text: "When is the submission due?" }, answer: "It is due on Fri 11 Dec 2026." });
    const t = await turn(model, "When is the submission due?", holds(due));
    expect(t.tool).toBe("search");
    expect(t.reply).toBe("It is due on Fri 11 Dec 2026.");
  });

  it("leaves a fact with a question mark inside it alone", async () => {
    const model = scripted({ kind: { kind: "keep it as a fact", text: "Asked \"who pays?\" and Dana said she does." } });
    const t = await turn(model, "I asked who pays and Dana said she does.", empty);
    expect(t.tool).toBe("add_claim");
  });

  it("knows the ways a small model says the notebook has no answer", () => {
    for (const s of ["The notebook doesn't have that yet.", 'The notebook does not have a specific answer to "How do machines find each other?" yet.', "There is no information about that.", "The items do not mention a venue."]) expect(NO_ANSWER.test(s), s).toBe(true);
    for (const s of ["It is due on Fri 11 Dec 2026.", "Creativity 10, functionality 25.", "Jonas has the keys now."]) expect(NO_ANSWER.test(s), s).toBe(false);
  });

  it("takes two texts as the same only when nearly all their words are shared", () => {
    expect(sameWords("Who pays for the venue?", "who pays for the venue")).toBe(true);
    expect(sameWords("Who pays for the venue?", "Who pays for the venue hire in March, and when?")).toBe(false);
    expect(sameWords("", "")).toBe(false);
  });
});

describe("a new fact and the closest claim", () => {
  const fact = (text: string) => ({ kind: "keep it as a fact", text });
  const holds = (...items: Item[]) => ({ search: async () => items });
  const rent: Item = { id: "c_1", kind: "claim", text: "The rent is 1,200 a month." };

  it("is not linked, nor the model asked, when the only claim has nothing to do with it", async () => {
    const model = scripted({ kind: fact("The demo video is due on Friday."), link: { how: "replaces" } });
    const t = await turn(model, "The demo video is due on Friday.", holds(rent));
    expect(t.tool).toBe("add_claim");
    expect(t.args).toEqual({ text: "The demo video is due on Friday." });
    expect(model.asked.map((a) => a.user.split(":")[0])).not.toContain("New fact");
  });

  it("replaces a claim about the same thing", async () => {
    const model = scripted({ kind: fact("The rent has gone up to 1,350 a month."), link: { how: "replaces" } });
    const t = await turn(model, "The rent has gone up to 1,350 a month.", holds(rent));
    expect(t.args.replaces).toEqual(["c_1"]);
  });

  it("doesn't replace a claim it shares no word with, even when the reranker found it close", async () => {
    const safe: Item = { id: "c_2", kind: "claim", text: "The flat is safe to live in.", rerank: 2 };
    const replaces = scripted({ kind: fact("The landlord confirmed the boiler passed its inspection."), link: { how: "replaces" } });
    expect((await turn(replaces, "The landlord confirmed the boiler passed its inspection.", holds(safe))).args.replaces).toBeUndefined();
    const supports = scripted({ kind: fact("The landlord confirmed the boiler passed its inspection."), link: { how: "supports" } });
    expect((await turn(supports, "The landlord confirmed the boiler passed its inspection.", holds(safe))).args.supports).toEqual(["c_2"]);
  });

  it("finds a shared subject through small changes of form, and not through filler words", () => {
    expect(sharesSubject("The lease ends on 30 June.", "When does the lease end?")).toBe(true);
    expect(sharesSubject("Ana holds the spare key.", "Who holds the spare key?")).toBe(true);
    expect(sharesSubject("The move-in date has slipped to 12 July.", "The move-in date is 5 July.")).toBe(true);
    expect(sharesSubject("The demo video is due on Friday.", "The rent is 1,200 a month.")).toBe(false);
    expect(sharesSubject("We have it now.", "They have it there.")).toBe(false);
  });
});

describe("the line under a progress bar", () => {
  it("says a WebLLM download in a few facts", () => {
    expect(tidyNote("Fetching param cache[9/11]: 370MB fetched. 91% completed, 36 secs elapsed. It can take a while when we first visit a page to populate the cache. Later refreshes will become faster.")).toBe("Downloading: part 9 of 11 · 370 MB · 36 s");
    expect(tidyNote("Loading model from cache[3/11]: 1204MB loaded. 40% completed, 2 secs elapsed.")).toBe("Loading from this browser: part 3 of 11 · 1.2 GB · 2 s");
  });
  it("leaves anything else as it came", () => {
    expect(tidyNote("Finish loading on WebGPU - apple")).toBe("Finish loading on WebGPU - apple");
    expect(tidyNote("The server answered.")).toBe("The server answered.");
  });
});

describe("unlooped", () => {
  it("cuts a reply where it starts repeating itself", () => {
    const loop = Array.from({ length: 24 }, (_, i) => `${i + 1}. (clarify) We've got the date and time.`).join("\n");
    expect(unlooped(loop)).toBe("(clarify) We've got the date and time.");
    expect(unlooped("Thanks, noted. The party is on the 18th. Thanks, noted. The party is on the 18th.")).toBe("Thanks, noted. The party is on the 18th.");
  });

  it("leaves a reply that doesn't repeat as it was written", () => {
    expect(unlooped(" Two things:\n1. The tap is on.\n2. The shed is locked. ")).toBe("Two things:\n1. The tap is on.\n2. The shed is locked.");
    expect(unlooped("")).toBe("");
  });
});

// The turns SmolLM2 360M gave on 5 Dec 2026: its first reply, then that reply's last paragraphs as the next.
const BOOK = "I'm a 38-year-old male. I've been working as an engineer for 10 years, and I've recently started to explore the idea of writing a book. I've always wanted to write about my experiences and the challenges I've faced in my career.\n\nI've been thinking about what kind of book would be most interesting, and what themes I'd like to explore. I'm considering writing about the challenges of being an engineer.\n\nI'd love to get feedback on this idea, so that I can refine it further. What do you think?";
const COPY = "I've been thinking about what kind of book would be most interesting, and what themes I'd like to explore. I'm considering writing about the challenges of being an engineer.\n\nI'd love to get feedback on this idea, so that I can refine it further. What do you think?";

describe("repeats", () => {
  it("finds a reply that copies an earlier one", () => {
    expect(repeats(COPY, ["Hello there.", BOOK])).toBe(true);
  });

  it("finds a short reply said before, or found inside an earlier one", () => {
    // The replay on 5 Dec 2026: this line was the reply to three messages in a row.
    expect(repeats("I'm a 38-year-old male.", ["I'm a 38-year-old male."])).toBe(true);
    expect(repeats("I'm a 38-year-old male.", [BOOK])).toBe(true);
  });

  it("lets a new reply through", () => {
    expect(repeats("I can't look up the weather, but MetService has the forecast for Waikanae tomorrow.", [BOOK])).toBe(false);
    expect(repeats("Good to know.", ["Thanks, noted."])).toBe(false);
    // A short reply whose words only start an earlier word ("male" in "females") is not inside it.
    expect(repeats("Thanks, male.", ["Thanks, males."])).toBe(false);
    expect(repeats(COPY, [])).toBe(false);
    expect(repeats("", ["Thanks, noted."])).toBe(false);
  });
});

describe("freeReply", () => {
  const h = { context: "home" };
  const history: History = [
    { role: "user", content: "I'm a 38 yo male." },
    { role: "assistant", content: BOOK },
  ];
  /** A model that gives these replies in turn, and keeps the history it was sent each time. */
  function replying(...replies: string[]): ChatProvider & { sent: number[] } {
    const sent: number[] = [];
    return {
      label: "stand-in",
      sent,
      async prepare() {},
      async complete(a: Ask) {
        sent.push(a.history?.length ?? 0);
        return replies[sent.length - 1] ?? "";
      },
    };
  }

  it("asks again without the conversation when the reply copies an earlier one", async () => {
    const model = replying(COPY, "This chat is yours alone. What would you like to talk about?");
    expect(await freeReply(model, h, history, "This is my personal chat.", [])).toBe("This chat is yours alone. What would you like to talk about?");
    expect(model.sent).toEqual([2, 0]);
  });

  it("gives nothing when the reply asked again still copies", async () => {
    const model = replying(COPY, COPY);
    expect(await freeReply(model, h, history, "This is my personal chat.", [])).toBe("");
  });

  it("asks once when the reply is new", async () => {
    const model = replying("Good to know.");
    expect(await freeReply(model, h, history, "This is my personal chat.", [])).toBe("Good to know.");
    expect(model.sent).toEqual([2]);
  });
});

describe("Ask / Add, for a model in the browser", () => {
  const items: Item[] = [
    { id: "c1", kind: "claim", text: "The hackathon submission is due on 12 December.", rerank: 6 },
    { id: "q1", kind: "question", text: "Who will record the demo video?", rerank: 2 },
    { id: "c2", kind: "claim", text: "The rent is 1,200 a month.", rerank: -11.4 },
  ];
  const holding = { search: async () => items };

  it("Ask answers from what bears on it, in one model call", async () => {
    const model = scripted({ answer: "It is due on 12 December." });
    const a = await askTurn(model, "When is the submission due?", holding);
    expect(a).toMatchObject({ reply: "It is due on 12 December.", unanswered: false });
    // The unrelated item is left out of what the model reads and what is shown.
    expect(a.found.map((f) => f.id)).toEqual(["c1", "q1"]);
    expect(model.asked).toHaveLength(1);
    expect(model.asked[0]!.user).not.toContain("rent");
  });

  it("Ask says so when nothing answers it, with no model call when nothing bears on it", async () => {
    const none = scripted({});
    expect(await askTurn(none, "Where is the party?", empty)).toMatchObject({ reply: "", unanswered: true });
    expect(none.asked).toHaveLength(0);
    const unsure = scripted({ answer: "The notebook doesn't have that yet." });
    expect(await askTurn(unsure, "Who is the landlord?", holding)).toMatchObject({ reply: "", unanswered: true });
  });

  it("Add tells an open question from a claim by the page's rule, not the model's", () => {
    for (const q of ["Is lunch included?", "We don't know who locks up", "Not sure when the lease ends", "Open question: who has the key", "No idea where the van is"]) expect(isOpenQuestion(q), q).toBe(true);
    for (const c of ["The lease ends on 30 June.", "Maya has the meter key.", "I booked the venue for Friday", "Nobody should park out front"]) expect(isOpenQuestion(c), c).toBe(false);
  });

  it("Add records a claim, naming the person, with no first step", async () => {
    const model = scripted({ name: { text: "Craig booked the venue for Friday." }, link: { how: "none" } });
    const r = await addTurn(model, "I booked the venue for Friday.", empty, "Craig");
    expect(r).toMatchObject({ tool: "add_claim", args: { text: "Craig booked the venue for Friday." } });
    expect(model.asked.map((a) => a.user.split(":")[0])).toEqual(["Person"]);
  });

  it("Add records an open question, and not one already open", async () => {
    const model = scripted({});
    expect(await addTurn(model, "Open question: who has the spare key?", empty)).toMatchObject({ tool: "ask_question", args: { text: "Who has the spare key?" } });
    const r = await addTurn(model, "Who will record the demo video?", holding);
    expect(r.already?.id).toBe("q1");
    expect(model.asked).toHaveLength(0);
  });

  it("Add links a new fact to the open question it answers", async () => {
    const model = scripted({ link: { how: "answers" } });
    const near = { search: async () => [items[1]!] };
    const r = await addTurn(model, "Ana will record the demo video.", near);
    expect(r).toMatchObject({ tool: "add_claim", args: { text: "Ana will record the demo video.", answers: ["q1"] }, target: { id: "q1" } });
  });
});

// Craig, 20 Dec 2026: "We will do them", after two proposals, was recorded as "The group has decided to carry out
// the actions under discussion", and the chat then said it couldn't see the actions recorded.
describe("the chat before a message", () => {
  const earlier: History = [
    { role: "user", content: "I think replies should stream into the chat, and the loading text should have a colour wave." },
    { role: "assistant", content: "Streaming first, then the colour wave on Thinking…" },
  ];

  it("is read by the first step, so the text can say what 'them' was", () => {
    const a = kindAsk("We will do them", { frame: true, reason: true }, undefined, earlier);
    expect(a.user).toContain("Earlier in the chat:\nPerson: I think replies should stream");
    expect(a.user).toMatch(/The person says: We will do them$/);
    expect(a.system).toContain("stands alone");
    // Two worked examples that point back go first; the measured ones follow unchanged.
    expect(a.examples![0]![0]).toContain("Agreed, we'll do both.");
    expect(a.examples!.length).toBe(kindAsk("x", { frame: true, reason: true }).examples!.length + 2);
  });

  it("leaves the first step as it was measured when there is none", () => {
    const a = kindAsk("We will do them", { frame: true, reason: true });
    expect(a.user).toBe("The person says: We will do them");
    expect(a.system).not.toContain("Earlier messages");
  });

  it("is passed on by classify", async () => {
    const model = scripted({ kind: { reason: "A decision.", kind: "keep it as a fact", text: "We will stream replies and animate the loading text." } });
    const k = await classify(model, "We will do them", undefined, earlier);
    expect(k).toMatchObject({ tool: "add_claim", text: "We will stream replies and animate the loading text." });
    expect(model.asked[0]!.user).toContain("Earlier in the chat:");
  });

  it("goes back to a server's model in full, and to a small one in part", async () => {
    const long: History = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `message ${i}` }) as const);
    const sent: number[] = [];
    const model: ChatProvider = { label: "m", prepare: async () => undefined, complete: async (a) => (sent.push(a.history!.length), `reply ${sent.length}`) };
    await freeReply(model, { context: "home" }, long, "hi", []);
    await freeReply(model, { context: "home" }, long, "hi", [], "other", 16);
    expect(sent).toEqual([4, 10]);
  });

  it("and what it recorded, which the reply would otherwise not know", () => {
    const sys = harnessSystem({ context: "home", recorded: [{ id: "c_1", kind: "claim", text: "Replies will stream into the chat." }] }, []);
    expect(sys).toContain("Recorded in the shared context from this chat so far");
    expect(sys).toContain("1. (claim) Replies will stream into the chat.");
    expect(harnessSystem({ context: "home" }, [])).not.toContain("Recorded in the shared context");
  });
});
