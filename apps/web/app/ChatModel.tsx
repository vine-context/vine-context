// Which model the chat uses, chosen in one place: Set up, Settings, and the
// dialog the chat's own "Model" button opens.
//
// Three choices. The one put first is the person's own model, reached with an
// address and a key that are kept in this browser: it can use the context's
// tools itself, and replies far better than anything that fits in a tab. The
// second is one small model that runs in the browser, for trying the chat with
// nothing to sign up for: the lightest that this computer's graphics can run.
// The third is no chat.
import { Alert } from "@squonkstack/ui/alert";
import { Button } from "@squonkstack/ui/button";
import { HStack } from "@squonkstack/ui/hstack";
import { LockIcon } from "@squonkstack/ui/icon";
import { Modal } from "@squonkstack/ui/modal";
import { RadioGroup } from "@squonkstack/ui/radio";
import { Text } from "@squonkstack/ui/text";
import { TextField } from "@squonkstack/ui/text-field";
import { VStack } from "@squonkstack/ui/vstack";
import { useEffect, useState } from "react";
import { fit, lostAt } from "../models/gpu.js";
import { listModels, LOCAL_MODELS, type ProviderConfig } from "../models/provider.js";
import { Progress } from "./Progress.js";
import { providerFor } from "./provider-cache.js";
import { runChecks, type Checks } from "./settings.js";

type LocalModel = (typeof LOCAL_MODELS)[number];
/** "browser" is the one model offered for running in the browser. */
export type ChatChoice = "server" | "browser" | "none";

/** What the form holds while it is being filled in. */
export interface ChatDraft {
  choice: ChatChoice;
  baseUrl: string;
  model: string;
  apiKey: string;
}

/** Download sizes, for saying what Set up will fetch. */
export const MODEL_BYTES: Record<string, number> = { "Qwen3.5-0.8B-q4f16_1-MLC": 0.4e9, "Qwen3.5-2B-q4f16_1-MLC": 1.0e9, "gemma3-1b-it-q4f16_1-MLC": 0.6e9, "SmolLM2-360M-Instruct-q4f16_1-MLC": 0.2e9 };

/** The one model offered for running in the browser (Craig, 5 Dec 2026): SmolLM2 360M, the smallest. A browser set up
 *  with one of the larger models before moves to it; the others stay in LOCAL_MODELS for the chat tests only. */
const OFFERED: LocalModel = LOCAL_MODELS.find((m) => m.id === "SmolLM2-360M-Instruct-q4f16_1-MLC")!;

export const browserModel = (_checks?: Checks): LocalModel => OFFERED;

/** The in-browser model the form's choice stands for, if it is one. */
export const chosenLocal = (d: ChatDraft, checks: Checks | undefined): LocalModel | undefined => (d.choice === "browser" ? browserModel(checks) : undefined);

/** Whether the model offered can run here: "no" means the choice is turned off. */
export const browserFit = (checks: Checks | undefined, m: LocalModel) => (checks ? fit(checks.gpu, m.vramMb, lostAt(m.id)) : { state: "ok" as const, why: undefined });

/** Places a model with a key is usually had from: the address field suggests them. */
const PRESETS = [
  { name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-5.4-mini", hint: "gpt-5.4-mini" },
  { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "", hint: "openai/gpt-5.4-mini" },
  { name: "Ollama", baseUrl: "http://localhost:11434/v1", model: "", hint: "llama3.2" },
  { name: "LM Studio", baseUrl: "http://localhost:1234/v1", model: "", hint: "The name LM Studio shows" },
] as const;

export function draftOf(chat: ProviderConfig): ChatDraft {
  if (chat.kind === "openai") return { choice: "server", baseUrl: chat.baseUrl, model: chat.model, apiKey: chat.apiKey ?? "" };
  return { choice: chat.kind === "webllm" ? "browser" : "none", baseUrl: PRESETS[0].baseUrl, model: PRESETS[0].model, apiKey: "" };
}

export function configOf(d: ChatDraft, checks: Checks | undefined): ProviderConfig {
  const local = chosenLocal(d, checks);
  if (local) return { kind: "webllm", model: local.id };
  if (d.choice === "server") return { kind: "openai", baseUrl: d.baseUrl.trim(), model: d.model.trim(), ...(d.apiKey.trim() ? { apiKey: d.apiKey.trim() } : {}) };
  return { kind: "none" };
}

/** What the model field can say about the server's own list of models. */
type ServerModels = { state: "idle" } | { state: "asking" } | { state: "listed"; models: { id: string; name?: string }[] } | { state: "failed"; status?: number };

/** A whole http(s) address, not one still being typed: a host with a dot in it, or this computer. */
function looksLikeServer(address: string): boolean {
  try {
    const url = new URL(address);
    return (url.protocol === "https:" || url.protocol === "http:") && (/\.[a-z]{2,}$/i.test(url.hostname) || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname));
  } catch {
    return false;
  }
}

/**
 * Whether to ask the server for its models. A hosted service (OpenAI, OpenRouter…)
 * refuses without a key, so asking it before one is typed only logs a 401 in the
 * console. A server on this computer or the local network usually needs no key.
 */
export function askForModels(address: string, apiKey: string): boolean {
  if (apiKey.trim()) return true;
  try {
    const host = new URL(address).hostname.toLowerCase();
    if (["localhost", "127.0.0.1", "[::1]", "::1"].includes(host) || host.endsWith(".local")) return true;
    if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
    return false;
  } catch {
    return false;
  }
}

/** The models the server at the address says it has, asked for a moment after the address or key stops changing. */
function useServerModels(baseUrl: string, apiKey: string, on: boolean): ServerModels {
  const [found, setFound] = useState<ServerModels>({ state: "idle" });
  useEffect(() => {
    const address = baseUrl.trim();
    if (!on || !looksLikeServer(address) || !askForModels(address, apiKey)) {
      setFound({ state: "idle" });
      return;
    }
    const stop = new AbortController();
    const wait = setTimeout(() => {
      setFound({ state: "asking" });
      listModels({ baseUrl: address, apiKey: apiKey.trim() || undefined }, stop.signal).then(
        (models) => setFound({ state: "listed", models }),
        (e) => !stop.signal.aborted && setFound({ state: "failed", status: (e as { status?: number }).status })
      );
    }, 600);
    return () => {
      clearTimeout(wait);
      stop.abort();
    };
  }, [baseUrl, apiKey, on]);
  return found;
}

/** The model field's helper text, which says whether the server listed its models. */
function modelHelp(found: ServerModels): string {
  if (found.state === "asking") return "The model's name on that server. Asking it which models it has…";
  if (found.state === "listed" && found.models.length) return `The model's name on that server: pick one of the ${found.models.length} it lists, or type one.`;
  if (found.state === "failed" && (found.status === 401 || found.status === 403)) return "The model's name on that server. Its models are listed here once its key is in.";
  if (found.state === "failed" || found.state === "listed") return "The model's name on that server. It didn't list its models, so type the name.";
  return "The model's name on that server.";
}

/** Your own model was chosen, and its address or name is still missing. */
export const incomplete = (d: ChatDraft) => d.choice === "server" && (!d.baseUrl.trim() || !d.model.trim());

/** The choice itself, and the address, model and key when it is your own model. */
export function ChatModelFields({ draft, onChange, checks, disabled = false }: { draft: ChatDraft; onChange(d: ChatDraft): void; checks?: Checks; disabled?: boolean }) {
  const small = browserModel(checks);
  const smallFit = browserFit(checks, small);
  const preset = PRESETS.find((p) => p.baseUrl === draft.baseUrl.trim());
  const found = useServerModels(draft.baseUrl, draft.apiKey, draft.choice === "server" && !disabled);
  // Before the server answers (or if it can't), its usual model; the list stays mounted so the field keeps its focus.
  const modelSuggestions = found.state === "listed" && found.models.length ? found.models.map((m) => ({ value: m.id, description: m.name })) : preset?.model ? [preset.model] : [];
  // Moving to another server also moves its usual model with it (none, for most), unless the person typed a model of their own.
  const changeAddress = (baseUrl: string) => {
    const next = PRESETS.find((p) => p.baseUrl === baseUrl.trim());
    const ownModel = draft.model.trim() !== "" && draft.model !== preset?.model;
    onChange({ ...draft, baseUrl, ...(next !== preset && !ownModel ? { model: next?.model ?? "" } : {}) });
  };
  // A model that can't run here isn't left chosen: the person would only find out after the download.
  useEffect(() => {
    if (draft.choice === "browser" && smallFit.state === "no") onChange({ ...draft, choice: "none" });
    // Only when what this computer can run becomes known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [smallFit.state]);
  return (
    <VStack gap="sm">
      <RadioGroup<ChatChoice>
        name="chat-model"
        aria-label="Chat model"
        value={draft.choice}
        onChange={(choice) => onChange({ ...draft, choice })}
        options={[
          {
            value: "server",
            label: "Your own model, with a key (recommended)",
            helperText: "A hosted model such as OpenAI's, or a model server on your computer such as Ollama. It uses the context by itself, and replies far better than a model that fits in a browser tab.",
            disabled,
          },
          {
            value: "browser",
            label: `${small.name}, in this browser`,
            helperText: `${smallFit.why ? `${smallFit.state === "no" ? "Can't run here" : "May not run here"}: ${smallFit.why} ` : ""}A small model, to try the chat with nothing to sign up for. ${small.download} to download, and about ${small.seconds} seconds a reply. Nothing you say leaves this browser.`,
            disabled: disabled || smallFit.state === "no",
          },
          { value: "none", label: "No chat", helperText: "Use the forms: they do everything chat does.", disabled },
        ]}
      />
      {draft.choice === "server" && (
        <VStack gap="sm">
          <TextField
            label="Address"
            helperText="The server's base address, ending in /v1: pick one, or type any server that speaks OpenAI's chat API."
            suggestions={PRESETS.map((p) => ({ value: p.baseUrl, label: p.name }))}
            value={draft.baseUrl}
            onChange={(e) => changeAddress(e.target.value)}
            fullWidth
            disabled={disabled}
            autoComplete="off"
          />
          <TextField label="API key" type="password" autoComplete="off" helperText="For a hosted model. A model server on your own computer usually needs none." value={draft.apiKey} onChange={(e) => onChange({ ...draft, apiKey: e.target.value })} fullWidth disabled={disabled} />
          <TextField label="Model" placeholder={preset?.hint} helperText={modelHelp(found)} suggestions={modelSuggestions} value={draft.model} onChange={(e) => onChange({ ...draft, model: e.target.value })} fullWidth disabled={disabled} autoComplete="off" />
          <HStack gap="xs" align="start">
            <Text as="span" tone="muted">
              <LockIcon />
            </Text>
            <Text tone="muted">The address and key stay in this browser. The key, and what you say in chat, go only to that address.</Text>
          </HStack>
        </VStack>
      )}
    </VStack>
  );
}

/** The chat's model, changed from the chat itself: checked (or fetched) before it is saved. */
export function ChatModelDialog({ open, chat, onClose, onSave }: { open: boolean; chat: ProviderConfig; onClose(): void; onSave(chat: ProviderConfig): void }) {
  const [draft, setDraft] = useState(() => draftOf(chat));
  const [checks, setChecks] = useState<Checks>();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ value: number; note?: string }>();
  const [error, setError] = useState<string>();
  // Each time it opens, it starts from what is in use.
  useEffect(() => {
    if (!open) return;
    // With chat off, it opens on the choice it recommends.
    setDraft(chat.kind === "none" ? { ...draftOf(chat), choice: "server" } : draftOf(chat));
    setError(undefined);
    setProgress(undefined);
    void runChecks().then(setChecks);
    // `chat` is read as the dialog opens, not followed while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const next = configOf(draft, checks);
  const save = async () => {
    setRunning(true);
    setError(undefined);
    try {
      if (next.kind !== "none") {
        setProgress({ value: 0 });
        await providerFor(next)!.prepare((fraction, note) => setProgress({ value: Math.round(fraction * 100), note }));
      }
      onSave(next);
      onClose();
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setRunning(false);
      setProgress(undefined);
    }
  };

  return (
    <Modal className="vine-modal"
      open={open}
      onClose={running ? undefined : onClose}
      title="Chat model"
      size="md"
      footer={
        <HStack gap="sm" justify="end">
          <Button variant="ghost" disabled={running} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" pending={running} disabled={running || incomplete(draft)} onClick={() => void save()}>
            {next.kind === "openai" ? "Check and use it" : next.kind === "webllm" ? "Use it" : "Turn chat off"}
          </Button>
        </HStack>
      }
    >
      <VStack gap="sm">
        <ChatModelFields draft={draft} onChange={setDraft} checks={checks} disabled={running} />
        {progress && <Progress label={next.kind === "webllm" ? "Loading the chat model" : "Asking the server"} value={progress.value} note={progress.note} />}
        {error && (
          <Alert tone="error" title="That model can't be used yet">
            {error}
          </Alert>
        )}
      </VStack>
    </Modal>
  );
}
