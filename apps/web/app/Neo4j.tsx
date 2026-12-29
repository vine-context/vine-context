// "View in Neo4j Browser": the context's graph, in Neo4j's own tool.
//
// Neo4j Browser draws a database it is connected to over Bolt. A context in
// this app lives inside the tab (Relate's WebAssembly build, on the browser's
// own storage), which nothing can connect to. So the graph is copied as
// Cypher (cypher.ts) and Neo4j Browser is opened beside it: connect it to a
// database, paste, run, and it draws the same claims, questions and links.
// The graph goes only to the clipboard, and from there to the database the
// person chooses: it is never put in the address Neo4j Browser is opened at.
import { Alert } from "@squonkstack/ui/alert";
import { Button } from "@squonkstack/ui/button";
import { Code } from "@squonkstack/ui/code";
import { HStack } from "@squonkstack/ui/hstack";
import { CheckIcon, ExternalLinkIcon } from "@squonkstack/ui/icon";
import { Link } from "@squonkstack/ui/link";
import { Modal } from "@squonkstack/ui/modal";
import { Spinner } from "@squonkstack/ui/spinner";
import { Text } from "@squonkstack/ui/text";
import { VStack } from "@squonkstack/ui/vstack";
import { useEffect, useRef, useState } from "react";
import { LinkButton } from "../../src/linkbutton.js";
import { toCypher, type CypherExport } from "./cypher.js";
import type { Row, Vine } from "./vine.js";

/** Neo4j's own Browser, as Neo4j hosts it: it runs in the tab and connects from there to whatever database it is given. */
export const NEO4J_BROWSER = "https://browser.neo4j.io/";
/** As many items as a snapshot gives (see Graph.snapshot). */
const LIMIT = 1000;
const small = { fontSize: "var(--squonk-roles-type-small)" } as const;

/**
 * Copies text in the same moment as the press, so it is done before anything else
 * (a new tab) takes the focus: a browser lets a page write to the clipboard only
 * while it has the focus. It selects the text in a hidden field inside the dialog,
 * as the dialog keeps the focus inside itself, and copies the selection.
 */
function copyNow(text: string, inside: Element | null): boolean {
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.setAttribute("aria-hidden", "true");
  field.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none";
  const was = document.activeElement as HTMLElement | null;
  (inside ?? document.body).appendChild(field);
  try {
    field.focus();
    field.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    was?.focus();
  }
}

/** Copies text the newer way, for a browser that refuses the one above. */
async function copyLater(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <HStack gap="sm" align="start">
      <span aria-hidden style={{ flex: "none", width: "1.6rem", height: "1.6rem", borderRadius: "50%", display: "grid", placeItems: "center", background: "var(--squonk-colors-background-subtle)", fontWeight: 600, ...small }}>
        {n}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
    </HStack>
  );
}

export function Neo4jDialog({ open, onClose, vine, context }: { open: boolean; onClose(): void; vine: Vine; context: string }) {
  const [made, setMade] = useState<CypherExport>();
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  /** The browser refused to copy: the Cypher is shown, selected, to copy by hand. */
  const [refused, setRefused] = useState(false);
  /** Copied and Neo4j Browser asked for: a link to it stays, for a browser that refused the new tab. */
  const [opened, setOpened] = useState(false);
  const shown = useRef<HTMLTextAreaElement>(null);
  // Read as the dialog opens, so it is the context as it stands now.
  useEffect(() => {
    if (!open) return;
    setMade(undefined);
    setError(undefined);
    setCopied(false);
    setRefused(false);
    setOpened(false);
    vine.host<Row>(context, "snapshot", { limit: LIMIT }).then(
      (snap) => setMade(toCypher(snap)),
      (e) => setError(String(e?.message ?? e)),
    );
  }, [open, vine, context]);

  const copy = async (inside: Element | null) => {
    if (!made) return false;
    const ok = copyNow(made.cypher, inside) || (await copyLater(made.cypher));
    setCopied(ok);
    setRefused(!ok);
    return ok;
  };
  // Once shown, the Cypher is selected, so a press of Ctrl+C or Cmd+C copies it.
  useEffect(() => {
    if (refused) shown.current?.select();
  }, [refused]);
  const download = () => {
    if (!made) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([made.cypher], { type: "text/plain" }));
    a.download = `${context}.cypher`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  // Copied first, then opened in the same press: the new tab takes the focus, and a page without
  // it can't copy; and a browser lets a page open a tab only as the answer to a press.
  const copyAndOpen = async (inside: Element | null) => {
    if (!(await copy(inside))) return;
    // With noopener, window.open gives null whether or not it opened the tab, so a page can't tell
    // a refused tab from an opened one: the link below is there for either.
    window.open(NEO4J_BROWSER, "_blank", "noopener");
    setOpened(true);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="View in Neo4j Browser"
      size="md"
      footer={
        <HStack gap="sm" justify="end" wrap>
          <Button variant="secondary" disabled={!made?.nodes} onClick={(e) => void copy((e.currentTarget as Element).closest('[role="dialog"]'))}>
            {copied ? (
              <>
                <CheckIcon /> Copied
              </>
            ) : (
              "Copy the Cypher"
            )}
          </Button>
          <Button variant="primary" disabled={!made?.nodes} onClick={(e) => void copyAndOpen((e.currentTarget as Element).closest('[role="dialog"]'))}>
            <ExternalLinkIcon /> Copy and open Neo4j Browser
          </Button>
        </HStack>
      }
    >
      <VStack gap="md">
        <Text tone="secondary">
          {context} is a real graph, kept in Relate inside this browser tab. Neo4j Browser draws a database it connects to, and nothing can connect to a tab, so the graph goes across as Cypher.
        </Text>
        {error && <Alert tone="error">{error}</Alert>}
        {refused && made && (
          <VStack gap="xs">
            <Alert tone="warning">
              This browser wouldn't let the page copy. The Cypher is below and selected: press Ctrl+C (Cmd+C on a Mac) to copy it, then <Link href={NEO4J_BROWSER} external underline="always">open Neo4j Browser</Link>. Or download it as a file.
            </Alert>
            <textarea
              ref={shown}
              readOnly
              aria-label="The Cypher to paste into Neo4j Browser"
              value={made.cypher}
              rows={6}
              onFocus={(e) => e.currentTarget.select()}
              style={{ width: "100%", boxSizing: "border-box", fontFamily: "var(--squonk-typography-fonts-code)", fontSize: "var(--squonk-roles-type-small)", padding: "var(--squonk-spacing-xs)", borderRadius: "var(--squonk-roles-radius-control)", border: "1px solid var(--squonk-colors-border-default)", background: "var(--squonk-colors-background-subtle)", color: "inherit", resize: "vertical" }}
            />
          </VStack>
        )}
        {opened && (
          <Alert tone="success">
            Copied. Neo4j Browser opens in a new tab; if it didn't, <Link href={NEO4J_BROWSER} external underline="always">open it here</Link>.
          </Alert>
        )}
        {!made && !error && (
          <HStack gap="sm" align="center">
            <Spinner label="Reading the graph" />
            <Text tone="muted">Reading the graph…</Text>
          </HStack>
        )}
        {made && made.nodes === 0 && <Alert tone="info">This context has nothing in it yet. Record a claim or a question first.</Alert>}
        {made && made.nodes > 0 && (
          <VStack gap="sm">
            <Step n={1}>
              <Text>
                <strong>Copy and open Neo4j Browser.</strong> The button below copies {made.nodes} items and {made.links} links as one Cypher statement, and opens Neo4j Browser in a new tab.
              </Text>
            </Step>
            <Step n={2}>
              <VStack gap="xxs">
                <Text>
                  <strong>Connect it to a database you can write to.</strong> A free AuraDB instance or Neo4j Desktop will do. So will Relate itself, served over Bolt from an empty folder:
                </Text>
                <Code block>relate serve -d scratch --bolt 7687</Code>
                <Text tone="muted" style={small}>
                  Then connect Neo4j Browser to bolt://localhost:7687, as the user relate with the token that command prints.
                </Text>
              </VStack>
            </Step>
            <Step n={3}>
              <Text>
                <strong>Paste and run.</strong> It draws the graph it has just made. Running it again changes nothing, so you can paste a newer copy over an older one.
              </Text>
            </Step>
            {made.truncated && <Alert tone="warning">This context holds more than {LIMIT} items: the newest {made.nodes} are copied.</Alert>}
            <Text tone="muted" style={small}>
              The graph goes to your clipboard and nowhere else. Search vectors are left out. <LinkButton onClick={download}>Download it as a file</LinkButton> instead.
            </Text>
          </VStack>
        )}
      </VStack>
    </Modal>
  );
}
