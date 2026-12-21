// Where the chat's language model comes from. The chat (chat.ts) needs one
// thing of a model: given a system line, a few worked examples and a message,
// return text, held to a JSON schema when one is given. Every provider below
// does that; none of them sees vine's tools or data except through the text
// the chat hands it.
//
//   - webllm:  a small model in this browser tab, on WebGPU. Nothing leaves it.
//   - openai:  any server that speaks OpenAI's chat completions: a local one
//              (Ollama, LM Studio, llama.cpp) or a hosted one with an API key.
//   - none:    no chat. Every action still works from the forms.
//
// A key, when one is given, is kept in this browser's storage and sent only
// to the address the person entered.

import { GpuLost, isGpuLoss, noteLost, noteWorked, plainly } from "./gpu.js";

export type Row = Record<string, any>;

export interface Ask {
  system: string;
  /** Worked examples: what was said, and the JSON the model should have answered. */
  examples?: [string, Row][];
  /** The conversation so far, before `user`: for a free reply (harness.ts). */
  history?: { role: "user" | "assistant"; content: string }[];
  user: string;
  /** A JSON schema the reply must match. Left out, the reply is plain text. */
  schema?: Row;
  maxTokens?: number;
}

export interface ChatProvider {
  /** What to call it in the interface. */
  readonly label: string;
  /** Loads the model, or checks the server answers. `onProgress` hears 0 to 1 and a line of text. */
  prepare(onProgress?: (fraction: number, text: string) => void): Promise<void>;
  complete(ask: Ask): Promise<string>;
}

export type ProviderConfig =
  | { kind: "none" }
  | { kind: "webllm"; model: string }
  | { kind: "openai"; baseUrl: string; model: string; apiKey?: string };

/**
 * The models offered for running in the browser. `tested` and `seconds` are both models' results on the same
 * 20 held-out messages (chat-test/sets.ts, "allotment"), run on vine's real search with the prompt the app uses
 * (see README.md): say them in the same form, so the
 * choice is size and speed against accuracy. `vramMb` is the graphics memory WebLLM's own model list says each
 * needs (`vram_required_MB`, @mlc-ai/web-llm 0.2): gpu.ts weighs it against what the computer has.
 */
export const LOCAL_MODELS = [
  {
    id: "Qwen3.5-0.8B-q4f16_1-MLC",
    name: "Qwen 3.5, 0.8B",
    download: "About 0.4 GB",
    vramMb: 1630,
    seconds: 5,
    tested: "In tests it chose the right action for 19 of 20 messages and got 17 fully right, and linked a new fact to the right item 4 times of 4.",
  },
  {
    id: "Qwen3.5-2B-q4f16_1-MLC",
    name: "Qwen 3.5, 2B",
    download: "About 1.0 GB",
    vramMb: 2245,
    seconds: 8,
    tested: "In the same tests it chose the right action for 19 of 20 messages and got 18 fully right, and linked a new fact to the right item 4 times of 4.",
  },
  // The one for weaker graphics: WebLLM's list gives it 711 MB of graphics memory, against 1,629 MB for Qwen 0.8B.
  {
    id: "gemma3-1b-it-q4f16_1-MLC",
    name: "Gemma 3, 1B",
    download: "About 0.6 GB",
    vramMb: 711,
    seconds: 4,
    tested: "The lightest on graphics memory, for a computer the others don't run on. In the same tests it chose the right action for 17 of 20 messages and got 14 fully right, but linked a new fact to the right item only 1 time of 4.",
  },
  // The one offered (Craig, 4 Dec 2026): the smallest download and the least graphics memory (376 MB in WebLLM's list),
  // so it runs where the others don't, a phone included. A model that works is put ahead of one that records every message rightly.
  {
    id: "SmolLM2-360M-Instruct-q4f16_1-MLC",
    name: "SmolLM2, 360M",
    download: "About 0.2 GB",
    vramMb: 376,
    seconds: 2,
    tested: "The smallest, so it runs on most computers and phones. In the same tests it chose the right action for 12 of 20 messages and got 9 fully right, and linked a new fact to the right item 1 time of 4: it often records a question or a greeting as a fact.",
  },
] as const;

export const messages = (a: Ask) => [
  { role: "system", content: a.system },
  ...(a.examples ?? []).flatMap(([u, r]) => [
    { role: "user", content: u },
    { role: "assistant", content: JSON.stringify(r) },
  ]),
  ...(a.history ?? []),
  { role: "user", content: a.user },
];

/** Qwen 3.5 writes an empty <think></think> before its answer even with thinking off. */
const unthink = (s: string) => s.replace(/^\s*<think>[\s\S]*?<\/think>\s*/, "");

/** The first JSON object in a reply, for servers that can't be held to a schema. */
function firstJson(s: string): string {
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  return start >= 0 && end > start ? s.slice(start, end + 1) : s;
}

/** What the page needs of a WebLLM engine. */
export interface Engine {
  chat: { completions: { create(r: Row): Promise<{ choices: { message: { content?: string | null } }[] }> } };
  unload?(): Promise<void>;
}
export type CreateEngine = (model: string, onProgress?: (fraction: number, note: string) => void) => Promise<Engine>;

/** Tokens of prompt and reply the engine makes room for. */
export const CONTEXT_WINDOW = 2048;

const createWebllm: CreateEngine = async (model, onProgress) => {
  if (!("gpu" in navigator)) throw new Error("This browser has no WebGPU, which a model in the browser needs. Choose another way to chat, or use the forms.");
  const { CreateMLCEngine } = await import("@mlc-ai/web-llm");
  // WebLLM sets aside room for 4,096 tokens of conversation by default. Nothing the page asks comes near half that
  // (the longest, the measured first step with its examples, is under 1,000), and the room is memory a phone hasn't got.
  return (await CreateMLCEngine(model, { initProgressCallback: (p: { progress: number; text: string }) => onProgress?.(p.progress, p.text) }, { context_window_size: CONTEXT_WINDOW })) as unknown as Engine;
};

export function webllm(model: string, create: CreateEngine = createWebllm): ChatProvider {
  let engine: Engine | undefined;
  /** A load under way: a second caller waits for it rather than loading a second copy of the model. */
  let loading: Promise<Engine> | undefined;
  const load = (onProgress?: (fraction: number, note: string) => void): Promise<Engine> => {
    if (engine) return Promise.resolve(engine);
    loading ??= create(model, onProgress)
      .then((e) => (engine = e))
      .finally(() => (loading = undefined));
    return loading;
  };
  /** Lets an engine whose device has gone go, unless another has already taken its place. */
  const drop = (gone: Engine | undefined) => {
    if (!gone || engine !== gone) return;
    engine = undefined;
    void gone.unload?.().catch(() => undefined);
  };
  // The graphics device can go at any moment: for want of memory, or because a phone put the page in the
  // background. WebLLM then drops the model, and every call after fails. A device lost once usually comes
  // back, so the model is loaded again and asked once more; lost a second time, the loss is remembered for
  // the Set up screen, and the person told what happened instead of what the library said.
  const lost = (gone: Engine | undefined) => {
    drop(gone);
    noteLost(model);
    return new GpuLost(model);
  };
  return {
    label: LOCAL_MODELS.find((m) => m.id === model)?.name ?? model,
    async prepare(onProgress) {
      try {
        await load(onProgress);
      } catch (e) {
        throw isGpuLoss(e) ? lost(engine) : plainly(e);
      }
    },
    async complete(a) {
      for (let tries = 1; ; tries++) {
        let used: Engine | undefined;
        try {
          used = await load();
          const r = await used.chat.completions.create({
            messages: messages(a),
            temperature: 0,
            max_tokens: a.maxTokens ?? 120,
            // A reply in words is kept from going round in circles; the measured JSON steps are left as they were scored.
            ...(a.schema ? { response_format: { type: "json_object", schema: JSON.stringify(a.schema) } } : { frequency_penalty: 0.6 }),
            extra_body: { enable_thinking: false },
          });
          noteWorked(model);
          return unthink(r.choices[0]?.message.content ?? "");
        } catch (e) {
          if (!isGpuLoss(e)) throw plainly(e);
          if (tries >= 2) throw lost(used);
          drop(used);
        }
      }
    },
  };
}

function openai(c: { baseUrl: string; model: string; apiKey?: string }): ChatProvider {
  const url = `${c.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const post = async (body: Row) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(c.apiKey ? { authorization: `Bearer ${c.apiKey}` } : {}) },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw Object.assign(new Error(`${url} answered ${res.status}: ${(await res.text()).slice(0, 200)}`), { status: res.status });
    return String((await res.json()).choices?.[0]?.message?.content ?? "");
  };
  // The newer hosted models refuse `max_tokens` and any temperature but their own: a server that
  // says so is asked the other way from then on, with room for the thinking those models do first.
  let newer = false;
  const reshape = (body: Row) => {
    const { max_tokens, temperature: _temperature, ...rest } = body;
    return { ...rest, ...(max_tokens ? { max_completion_tokens: Math.max(Number(max_tokens) * 10, 1000) } : {}) };
  };
  const send = async (body: Row) => {
    if (newer) return post(reshape(body));
    try {
      return await post(body);
    } catch (e) {
      if ((e as { status?: number }).status !== 400 || !/max_tokens|temperature/i.test(String((e as Error).message))) throw e;
      newer = true;
      return post(reshape(body));
    }
  };
  // Not every server takes a schema; one that refused it once isn't asked again.
  let schemas = true;
  return {
    label: `${c.model} at ${new URL(url).host}`,
    async prepare() {
      await send({ model: c.model, messages: [{ role: "user", content: "Say OK." }], max_tokens: 5 });
    },
    async complete(a) {
      const base = { model: c.model, messages: messages(a), temperature: 0, max_tokens: a.maxTokens ?? 200 };
      if (a.schema && schemas) {
        try {
          return unthink(await send({ ...base, response_format: { type: "json_schema", json_schema: { name: "reply", strict: true, schema: a.schema } } }));
        } catch (e) {
          if ((e as { status?: number }).status !== 400) throw e;
          schemas = false;
        }
      }
      const text = unthink(await send(a.schema ? { ...base, messages: [...base.messages.slice(0, -1), { role: "user", content: `${a.user}\n\nAnswer with one JSON object matching this schema, and nothing else:\n${JSON.stringify(a.schema)}` }] } : base));
      return a.schema ? firstJson(text) : text;
    },
  };
}

/** Models that don't chat, which a server's list also holds: embeddings, speech, images, moderation. */
const NOT_CHAT = /embed|tts|whisper|transcri|dall-e|image|sora|moderation|davinci|babbage|realtime|audio|computer-use/i;

/**
 * The chat models a server that speaks OpenAI's API says it has (GET /models), with the
 * names some servers give them (OpenRouter's "OpenAI: GPT-5.4 Mini"). Throws as fetch does,
 * or with the status the server answered.
 */
export async function listModels(c: { baseUrl: string; apiKey?: string }, signal?: AbortSignal): Promise<{ id: string; name?: string }[]> {
  const url = `${c.baseUrl.trim().replace(/\/+$/, "")}/models`;
  const res = await fetch(url, { headers: c.apiKey ? { authorization: `Bearer ${c.apiKey}` } : {}, signal });
  if (!res.ok) throw Object.assign(new Error(`${url} answered ${res.status}`), { status: res.status });
  const data = ((await res.json()) as { data?: { id?: unknown; name?: unknown }[] }).data ?? [];
  return data
    .filter((m): m is { id: string; name?: unknown } => typeof m.id === "string" && !NOT_CHAT.test(m.id))
    .map((m) => ({ id: m.id, ...(typeof m.name === "string" && m.name !== m.id ? { name: m.name } : {}) }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function makeProvider(c: ProviderConfig): ChatProvider | undefined {
  if (c.kind === "webllm") return webllm(c.model);
  if (c.kind === "openai") return openai(c);
  return undefined;
}
