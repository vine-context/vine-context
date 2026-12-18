// Set up: shown on a first visit, and again from Settings. It says what will
// run on this computer, what each part costs to download, and what this
// browser can do, before fetching anything. Each part stands on its own:
// search works by words until the sentence model is in, and every action
// works from the forms when there is no chat model.
import { Alert } from "@squonkstack/ui/alert";
import { Badge } from "@squonkstack/ui/badge";
import { Button } from "@squonkstack/ui/button";
import { Card } from "@squonkstack/ui/card";
import { Heading } from "@squonkstack/ui/heading";
import { HStack } from "@squonkstack/ui/hstack";
import { Split } from "@squonkstack/ui/split";
import { Switch } from "@squonkstack/ui/switch";
import { Text } from "@squonkstack/ui/text";
import { VStack } from "@squonkstack/ui/vstack";
import { useEffect, useState } from "react";
import type React from "react";
import { browserFit, browserModel, ChatModelFields, chosenLocal, configOf, draftOf, incomplete, MODEL_BYTES } from "./ChatModel.js";
import { Progress } from "./Progress.js";
import { providerFor } from "./provider-cache.js";
import { useInstall } from "./install.js";
import { gigabytes, runChecks, type Checks, type Settings } from "./settings.js";
import type { Vine } from "./vine.js";

const EMBEDDER_BYTES = 34e6;
const RERANKER_BYTES = 5e6;

interface Progress {
  label: string;
  value: number;
  note?: string;
  done?: boolean;
}

/**
 * `mode` "first" is the first visit: it introduces itself and can be skipped. "settings" is the same
 * choices inside Settings: no introduction, nothing to skip, and it says when it has saved.
 */
export function Setup({ vine, settings, onDone, mode = "first", name }: { vine: Vine; settings: Settings; onDone(s: Settings): void; mode?: "first" | "settings"; name?: React.ReactNode }) {
  const [saved, setSaved] = useState(false);
  const [checks, setChecks] = useState<Checks>();
  const [meaning, setMeaning] = useState(settings.meaning);
  const [rerank, setRerank] = useState(settings.rerank);
  const [draft, setDraft] = useState(() => draftOf(settings.chat));
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [error, setError] = useState<string>();

  const { way, install } = useInstall();
  // Checked again once installed: the browser may now keep this page's storage.
  useEffect(() => {
    void runChecks().then(setChecks);
  }, [way === "installed"]);
  /** The one model offered for the browser, and whether this computer's graphics can run it. */
  const small = browserModel(checks);
  const anyLocal = browserFit(checks, small).state !== "no";
  // The worker reports each file of a model as it arrives.
  useEffect(
    () =>
      vine.on((e) => {
        if (e.event !== "download" || typeof e.data.progress !== "number" || !String(e.data.file ?? "").endsWith(".onnx")) return;
        const which = e.data.model === "reranker" ? "reranker" : "embedder";
        setProgress((p) => ({ ...p, [which]: { ...p[which]!, value: Math.round(e.data.progress) } }));
      }),
    [vine],
  );

  const local = chosenLocal(draft, checks);
  const needs = (meaning ? EMBEDDER_BYTES : 0) + (meaning && rerank ? RERANKER_BYTES : 0) + (local ? MODEL_BYTES[local.id]! : 0);
  const tooBig = checks?.free !== undefined && needs > checks.free;
  const chat = configOf(draft, checks);
  const serverIncomplete = incomplete(draft);

  async function run() {
    setRunning(true);
    setError(undefined);
    const steps: Record<string, Progress> = {};
    if (meaning) steps.embedder = { label: "Search by meaning", value: 0 };
    if (meaning && rerank) steps.reranker = { label: "Reranker", value: 0 };
    if (chat.kind !== "none") steps.chat = { label: chat.kind === "webllm" ? `Chat model: ${local!.name}` : "Chat model server", value: 0 };
    setProgress(steps);
    const finish = (k: string, note?: string) => setProgress((p) => ({ ...p, [k]: { ...p[k]!, value: 100, done: true, note } }));
    try {
      if (meaning) {
        await vine.ask("prepare_models", { embedder: true, reranker: rerank });
        finish("embedder");
        if (rerank) finish("reranker");
      } else await vine.ask("set_rerank", { on: false });
      if (chat.kind !== "none") {
        await providerFor(chat)!.prepare((fraction, text) => setProgress((p) => ({ ...p, chat: { ...p.chat!, value: Math.round(fraction * 100), note: text } })));
        finish("chat", chat.kind === "openai" ? "The server answered." : undefined);
      }
      onDone({ done: true, meaning, rerank: meaning && rerank, chat });
      setRunning(false);
      setSaved(true);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
      setRunning(false);
    }
  }

  return (
    <VStack gap="lg">
      {mode === "first" && (
        <VStack gap="xs">
          <Heading level={1}>Set up Vine Context in this browser</Heading>
          <Text tone="secondary">
            Vine Context runs on your computer. This page has no server behind it: your contexts are kept in this browser and shared straight with the people you invite. Setting up downloads the models it
            uses, once.
          </Text>
        </VStack>
      )}
      {name}

      <Card variant="outlined">
        <VStack gap="sm">
          <Heading level={4} as="h2">What this browser can do</Heading>
          {!checks ? (
            <Text tone="muted">Checking…</Text>
          ) : (
            <VStack gap="xs">
              <Split>
                <Text>Storage for your contexts</Text>
                <Badge tone={checks.storage ? "success" : "error"} variant="dot">
                  {checks.storage ? "Available" : "Not available"}
                </Badge>
              </Split>
              <Split>
                <Text>Space this page may use</Text>
                <Badge tone={tooBig ? "warning" : "neutral"} variant="dot">
                  {checks.free === undefined ? "Not reported" : `${gigabytes(checks.free)} free`}
                </Badge>
              </Split>
              {checks.persisted !== undefined && (
                <Split>
                  <Text>Kept when space runs short</Text>
                  <Badge tone={checks.persisted ? "success" : "neutral"} variant="dot">
                    {checks.persisted ? "Yes" : "Not promised"}
                  </Badge>
                </Split>
              )}
              <Split>
                <Text>Graphics for a chat model (WebGPU)</Text>
                <Badge tone={anyLocal ? "success" : "warning"} variant="dot">
                  {anyLocal ? "Available" : checks.webgpu ? "Not enough for a model" : "Not available"}
                </Badge>
              </Split>
            </VStack>
          )}
          {checks && !checks.storage && (
            <Alert tone="error" variant="tinted">
              This browser doesn't offer the private file storage Vine Context keeps your contexts in. Try a current Chrome, Edge, Safari or Firefox, outside private browsing.
            </Alert>
          )}
        </VStack>
      </Card>

      {way !== "installed" && way !== "none" && <InstallCard way={way} onInstall={() => void install()} />}

      <Card variant="outlined">
        <VStack gap="sm">
          <Heading level={4} as="h2">Search</Heading>
          <Switch
            label="Search by meaning"
            helperText="A small sentence model, 34 MB. A question finds a claim that answers it even when they share no words. Off, search matches words only."
            checked={meaning}
            onChange={setMeaning}
            disabled={running}
          />
          <Switch
            label="Rerank results"
            helperText="A second small model, 5 MB, puts the best of the first twenty results first. In tests it found the right claim first 14 times in 20, against 10 without. Each search takes about 0.2 seconds longer."
            checked={meaning && rerank}
            onChange={setRerank}
            disabled={running || !meaning}
          />
        </VStack>
      </Card>

      <Card variant="outlined">
        <VStack gap="sm">
          <Heading level={4} as="h2">Chat</Heading>
          <Text tone="secondary">
            Chat lets you talk to your context in plain words: ask what the group knows, or tell it something to record. It is at its best with a model of your own: add its address and key here, and they stay in this
            browser.
          </Text>
          {checks && !anyLocal && (
            <Alert tone="info" variant="tinted">
              This computer's graphics can't run a chat model in the browser. Search by meaning and the reranker don't need them: they run on the processor. For chat, use your own model, or the forms.
            </Alert>
          )}
          <ChatModelFields draft={draft} onChange={setDraft} checks={checks} disabled={running} />
        </VStack>
      </Card>

      {tooBig && (
        <Alert tone="warning" title="Not enough space">
          These choices need about {gigabytes(needs)} and this page may use {gigabytes(checks!.free!)}. Free some disk space, or use your own model for chat, which downloads nothing.
        </Alert>
      )}
      {error && (
        <Alert tone="error" title="Set up didn't finish">
          {error} What was downloaded is kept; press the button again to carry on.
        </Alert>
      )}
      {Object.keys(progress).length > 0 && (
        <Card variant="filled">
          <VStack gap="sm">
            {Object.entries(progress).map(([k, p]) => (
              <Progress key={k} label={p.label} value={p.value} note={p.note} done={p.done} />
            ))}
          </VStack>
        </Card>
      )}

      <HStack gap="sm" justify="end">
        {mode === "first" && (
          <Button variant="ghost" disabled={running} onClick={() => onDone({ done: true, meaning: false, rerank: false, chat: { kind: "none" } })}>
            Skip for now
          </Button>
        )}
        {mode === "settings" && saved && !running && <Text tone="success">Saved.</Text>}
        <Button variant="primary" pending={running} disabled={running || serverIncomplete || (checks ? !checks.storage : true)} onClick={() => (setSaved(false), void run())}>
          {mode === "settings" ? "Save search and chat" : needs > 0 ? `Set up (${needs >= 1e9 ? gigabytes(needs) : `${Math.round(needs / 1e6)} MB`})` : "Set up"}
        </Button>
      </HStack>
    </VStack>
  );
}

/** Installing as an app: what it changes, and how to do it in this browser. */
function InstallCard({ way, onInstall }: { way: "prompt" | "ios" | "safari-mac"; onInstall(): void }) {
  return (
    <Card variant="outlined">
      <VStack gap="sm">
        <Heading level={4} as="h2">Install as an app</Heading>
        <Text tone="secondary">
          Installed, Vine Context opens in a window of its own, and the browser is much less likely to clear your contexts and the downloaded models when space runs short. It doesn't give it more space.
        </Text>
        {way === "prompt" ? (
          <HStack justify="end">
            <Button variant="secondary" onClick={onInstall}>
              Install
            </Button>
          </HStack>
        ) : (
          <>
            <Text>{way === "ios" ? "Tap Share, then Add to Home Screen, and open Vine Context from there." : "In Safari's menu bar choose File, then Add to Dock, and open Vine Context from the Dock."}</Text>
            <Text tone="muted">The app has its own storage: set it up there. Contexts made in this tab stay here.</Text>
          </>
        )}
      </VStack>
    </Card>
  );
}
