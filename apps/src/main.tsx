import { Alert } from "@squonkstack/ui/alert";
import { Button } from "@squonkstack/ui/button";
import { EmptyState } from "@squonkstack/ui/empty-state";
import { HStack } from "@squonkstack/ui/hstack";
import { LayersIcon } from "@squonkstack/ui/icon";
import { Presentation } from "@squonkstack/ui/presentation";
import { Spinner } from "@squonkstack/ui/spinner";
import { Text } from "@squonkstack/ui/text";
import { VStack } from "@squonkstack/ui/vstack";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { NoToolCalls, asks, useBridge, type Bridge } from "./bridge";
import { LinkButton } from "./linkbutton";
import type { Panel } from "./panel";
import { VineTheme } from "./theme";
import { Conflicts } from "./views/Conflicts";
import { Connection, isConnection } from "./views/Connection";
import { Contexts } from "./views/Contexts";
import { Explorer } from "./views/Explorer";
import { Receipt } from "./views/Receipt";

declare global {
  interface Window {
    __VINE_VIEW__?: string;
  }
}

/**
 * The `console` view is the Contexts view, opened on its Settings tab's
 * Connection section. Where the host doesn't pass tool calls on, that view
 * has nothing to read from, so the connection it was opened with is shown alone.
 */
function Console({ b, open }: { b: Bridge; open?: (p: Panel) => void }) {
  if (b.canCall) return <Contexts b={b} open={open} start="connection" />;
  return (
    <VStack gap="md">
      <Connection b={b} initial={isConnection(b.data) ? b.data : undefined} />
      <Text tone="muted">For people and join codes, ask your agent to open the contexts panel.</Text>
    </VStack>
  );
}

const VIEWS: Record<string, (p: { b: Bridge; open?: (p: Panel) => void }) => React.ReactNode> = {
  console: Console,
  contexts: Contexts,
  explorer: Explorer,
  receipt: Receipt,
  conflicts: Conflicts,
};


function Root() {
  const b = useBridge();
  // A panel opened from another view (the receipt), shown in its place.
  const [panel, setPanel] = useState<{ view: Panel; data: unknown }>();
  const [error, setError] = useState<string>();
  if (!b)
    return (
      <HStack gap="xs" align="center">
        <Spinner label="Connecting" />
        <Text tone="muted">Connecting…</Text>
      </HStack>
    );
  if ("error" in b) return <Alert tone="error">{b.error}</Alert>;

  // Larger display modes, best first: fullscreen is the side or full-window
  // panel in hosts that have one; pip floats. Inline hosts just swap in place.
  const setMode = async (want: ("fullscreen" | "pip" | "inline")[]) => {
    const ctx = b.app.getHostContext();
    const mode = want.find((m) => ctx?.availableDisplayModes?.includes(m));
    if (mode && ctx?.displayMode !== mode) await b.app.requestDisplayMode({ mode }).catch(() => undefined);
  };
  const open = async (view: Panel) => {
    setError(undefined);
    try {
      setPanel({ view, data: await b.call("open_view", { view }) });
      await setMode(["fullscreen", "pip"]);
    } catch (e) {
      if (!(e instanceof NoToolCalls)) return setError((e as Error).message);
      await b.say(asks("open_view", { view }));
    }
  };
  const back = async () => {
    setPanel(undefined);
    await setMode(["inline"]);
  };

  // A view opened in a chat with no context: the tool's answer is written for the agent, so the person gets their own.
  if (b.failed && /has no context yet/.test(b.failed) && !panel)
    return (
      <EmptyState
        icon={<LayersIcon />}
        title="No context in this chat yet"
        body="Turn one on, or create one, and its graph, claims and questions show here."
        action={
          <Button variant="primary" onClick={() => void open("contexts")}>
            Choose a context
          </Button>
        }
      />
    );
  if (b.failed && !panel) return <Alert tone="error">{b.failed}</Alert>;

  if (panel) {
    const View = VIEWS[panel.view];
    return (
      <VStack gap="sm">
        <HStack>
          <Button variant="ghost" onClick={back}>
            ← Back
          </Button>
        </HStack>
        <View b={{ ...b, data: panel.data }} />
      </VStack>
    );
  }
  // ui://vine/view serves open_view, which shows any of three views: which one comes with the call (its result, else its input).
  let name = window.__VINE_VIEW__ ?? "";
  if (name === "view") {
    const data = b.data as { view?: string; url?: string } | undefined;
    if (data?.view === "browser" && data.url)
      return (
        <Alert tone="info" variant="tinted" title="The views are open in your browser">
          <LinkButton onClick={() => void b.app.openLink({ url: data.url! }).catch(() => undefined)}>Open them again</LinkButton>. The link works on this machine only, and acts as you: don't share it.
        </Alert>
      );
    name = data?.view ?? (b.input ? String(b.input.view ?? "contexts") : "");
    if (!name)
      return (
        <HStack gap="xs" align="center">
          <Spinner label="Opening" />
          <Text tone="muted">Opening…</Text>
        </HStack>
      );
  }
  const View = VIEWS[name];
  if (!View) return <Alert tone="error">Unknown view.</Alert>;
  return (
    <VStack gap="sm">
      <View b={b} open={open} />
      {error && <Alert tone="error">{error}</Alert>}
    </VStack>
  );
}

createRoot(document.getElementById("root")!).render(
  <VineTheme>
    <Presentation register="compact">
      <Root />
    </Presentation>
  </VineTheme>,
);
