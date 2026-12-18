// A context's own views: its claims, its open questions, and the people in
// it. These are the forms: everything chat does can be done here without a
// model.
import { Alert } from "@squonkstack/ui/alert";
import { Badge } from "@squonkstack/ui/badge";
import { Button } from "@squonkstack/ui/button";
import { Card } from "@squonkstack/ui/card";
import { Code } from "@squonkstack/ui/code";
import { EmptyState } from "@squonkstack/ui/empty-state";
import { Heading } from "@squonkstack/ui/heading";
import { HStack } from "@squonkstack/ui/hstack";
import { Split } from "@squonkstack/ui/split";
import { Text } from "@squonkstack/ui/text";
import { Textarea } from "@squonkstack/ui/textarea";
import { TextField } from "@squonkstack/ui/text-field";
import { AddIcon, EditIcon } from "@squonkstack/ui/icon";
import { IconButton } from "@squonkstack/ui/icon-button";
import { VStack } from "@squonkstack/ui/vstack";
import { useState, type FormEvent, type ReactNode } from "react";
import { Conflicts } from "../../src/views/Conflicts.js";
import { viewData, workerBridge } from "./bridge.js";
import type { Row, Vine } from "./vine.js";

/** What the tabs show, read again whenever the context changes. */
export interface ContextData {
  info: Row;
  /** Members found through the signalling relays whose links keep failing to connect: name and fingerprint. */
  unreachable: Row[];
  claims: Row[];
  questions: Row[];
  /** Pairs of current claims where one contradicts the other. */
  conflicts: Row[];
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await f();
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/** A text to add, with its button under it: the panel beside the chat is narrow. */
function AddForm({ label, placeholder, action, pending, onSubmit }: { label: string; placeholder?: string; action: string; pending: boolean; onSubmit(text: string): Promise<unknown> }) {
  const [text, setText] = useState("");
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const t = text.trim();
    if (t) void onSubmit(t).then(() => setText(""));
  };
  return (
    <form onSubmit={submit}>
      <VStack gap="xs">
        <Textarea
          label={label}
          placeholder={placeholder}
          rows={2}
          autoResize
          fullWidth
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
          }}
        />
        <HStack justify="end">
          <Button type="submit" variant="secondary" pending={pending} disabled={pending || !text.trim()}>
            <AddIcon /> {action}
          </Button>
        </HStack>
      </VStack>
    </form>
  );
}

const by = (r: Row) => `${r.recorded_by} · ${new Date(String(r.recorded_at)).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;
const small = { fontSize: "var(--squonk-roles-type-small)" } as const;

/** One item in a panel list: its text, and who recorded it when. */
function Item({ text, meta }: { text: string; meta: string }) {
  return (
    <li style={{ padding: "var(--squonk-spacing-sm) 0", borderBottom: "1px solid var(--squonk-roles-color-divider)" }}>
      <VStack gap="xxs">
        <Text>{text}</Text>
        <Text tone="muted" style={small}>
          {meta}
        </Text>
      </VStack>
    </li>
  );
}
const List = ({ children }: { children: ReactNode }) => <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{children}</ul>;

/** Filters a list as the person types; Enter searches the whole context by meaning. */
function Filter({ value, onChange, onSearch, pending, placeholder }: { value: string; onChange(v: string): void; onSearch?(q: string): void; pending?: boolean; placeholder: string }) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onSearch?.(value.trim());
      }}
    >
      <TextField aria-label="Filter" type="search" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} fullWidth autoComplete="off" disabled={pending} />
    </form>
  );
}

const matches = (q: string) => {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return (r: Row) => words.every((w) => String(r.text).toLowerCase().includes(w));
};

export function Claims({ vine, context, data, refresh }: { vine: Vine; context: string; data: ContextData; refresh(): Promise<void> }) {
  const add = useAction();
  const search = useAction();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ query: string; rows: Row[] }>();
  const shown = q.trim() ? data.claims.filter(matches(q)) : data.claims;
  return (
    <VStack gap="md">
      <AddForm
        label="Add a claim"
        placeholder="A fact, a decision or a finding the group holds"
        action="Add claim"
        pending={add.busy}
        onSubmit={(text) => add.run(async () => (await vine.call(context, "add_claim", { text }), await refresh()))}
      />
      {add.error && <Alert tone="error">{add.error}</Alert>}
      <VStack gap="xs">
        <Filter
          value={q}
          onChange={(v) => (setQ(v), v.trim() || setFound(undefined))}
          placeholder="Filter, or Enter to search by meaning"
          pending={search.busy}
          onSearch={(query) => void search.run(async () => setFound({ query, rows: await vine.call<Row[]>(context, "search", { query, limit: 8 }) }))}
        />
        {search.error && <Alert tone="error">{search.error}</Alert>}
      </VStack>
      {found && (
        <VStack gap="xs">
          <Split align="center">
            <Text variant="eyebrow" tone="muted">
              Search: "{found.query}"
            </Text>
            <Button variant="ghost" onClick={() => setFound(undefined)}>
              Clear
            </Button>
          </Split>
          {found.rows.length === 0 && <Text tone="muted">Nothing found.</Text>}
          <List>
            {found.rows.map((r) => (
              <li key={r.id} style={{ padding: "var(--squonk-spacing-xs) 0" }}>
                <HStack gap="xs" align="baseline">
                  <Badge tone={r.kind === "question" ? "info" : "neutral"} variant="outline">
                    {r.kind}
                  </Badge>
                  <Text>{r.text}</Text>
                </HStack>
              </li>
            ))}
          </List>
        </VStack>
      )}
      <VStack gap="none">
        <Text variant="eyebrow" tone="muted">
          {q.trim() ? `${shown.length} of ${data.claims.length} current claims` : "Current claims"}
        </Text>
        {data.claims.length === 0 ? (
          <EmptyState title="No claims yet" body="Add the first above, or tell the chat something the group has decided." />
        ) : (
          <List>
            {shown.map((c) => (
              <Item key={c.id} text={c.text} meta={by(c)} />
            ))}
          </List>
        )}
      </VStack>
    </VStack>
  );
}

export function Questions({ vine, context, data, refresh }: { vine: Vine; context: string; data: ContextData; refresh(): Promise<void> }) {
  const ask = useAction();
  const [q, setQ] = useState("");
  const shown = q.trim() ? data.questions.filter(matches(q)) : data.questions;
  return (
    <VStack gap="md">
      <AddForm
        label="Ask a question"
        placeholder="Something the group still needs to find out"
        action="Ask"
        pending={ask.busy}
        onSubmit={(text) => ask.run(async () => (await vine.call(context, "ask_question", { text }), await refresh()))}
      />
      {ask.error && <Alert tone="error">{ask.error}</Alert>}
      {data.questions.length > 4 && <Filter value={q} onChange={setQ} placeholder="Filter questions" />}
      <VStack gap="none">
        <Text variant="eyebrow" tone="muted">
          {q.trim() ? `${shown.length} of ${data.questions.length} open questions` : "Open questions"}
        </Text>
        {data.questions.length === 0 ? (
          <EmptyState title="No open questions" body="A question stays open until a claim answers it." />
        ) : (
          <List>
            {shown.map((x) => (
              <Item key={x.id} text={x.text} meta={`${by(x)}${x.replies ? ` · ${x.replies} ${x.replies === 1 ? "reply" : "replies"}` : ""}`} />
            ))}
          </List>
        )}
      </VStack>
    </VStack>
  );
}

export function People({ vine, context, data, canInvite = true, compact = false, onEditName }: { vine: Vine; context: string; data: ContextData; canInvite?: boolean; /** In a popover: no headings of its own. */ compact?: boolean; /** Opens the form that changes your name. */ onEditName?(): void }) {
  const share = useAction();
  const [code, setCode] = useState<string>();
  const [copied, setCopied] = useState(false);
  const people: Row[] = data.info.people ?? [];
  const admin = data.info.you?.role === "admin";
  // Members who are online (found through the signalling relays) but whose links keep failing to connect.
  const blocked = new Set<string>(data.unreachable.map((u: Row) => String(u.fingerprint)));
  return (
    <VStack gap="lg">
      <VStack gap="sm">
        {!compact && <Heading level={4} as="h2">People</Heading>}
        {people.map((p) => (
          <Split key={p.fingerprint ?? p.name}>
            <HStack gap="xs" align="center">
              <Text>{p.name}</Text>
              <Text tone="muted">{p.role}</Text>
              {onEditName && !p.removed_at && p.name === data.info.you?.name && <IconButton icon={<EditIcon />} label="Change your name" tooltip variant="ghost" onClick={onEditName} />}
            </HStack>
            <Badge tone={p.removed_at ? "error" : p.name === data.info.you?.name ? "primary" : p.online ? "success" : blocked.has(p.fingerprint) ? "warning" : "neutral"} variant="dot">
              {p.removed_at ? "Removed" : p.name === data.info.you?.name ? "You" : p.online ? "Linked" : blocked.has(p.fingerprint) ? "Found, can't link" : "Not linked"}
            </Badge>
          </Split>
        ))}
      </VStack>
      {!canInvite && <Text tone="muted">The example isn't shared. Start a context of your own to invite people.</Text>}
      {canInvite && <VStack gap="sm">
        <Heading level={compact ? 4 : 2}>Invite someone</Heading>
        <Text tone="secondary">A join code lets one person in: they paste it into their own Vine Context. Keep this browser open until they use it.</Text>
        {admin ? (
          <HStack gap="sm">
            <Button pending={share.busy} onClick={() => void share.run(async () => (setCopied(false), setCode((await vine.host<Row>(context, "share", {})).code)))}>
              Make a join code
            </Button>
          </HStack>
        ) : (
          <Text tone="muted">Only an admin can invite people.</Text>
        )}
        {share.error && <Alert tone="error">{share.error}</Alert>}
        {code && (
          <Card variant="filled">
            <VStack gap="sm">
              <Code block>{code}</Code>
              <HStack gap="sm" align="center">
                <Button variant="secondary" onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true))}>
                  Copy
                </Button>
                {copied && <Text tone="success">Copied.</Text>}
              </HStack>
            </VStack>
          </Card>
        )}
      </VStack>}
    </VStack>
  );
}

/**
 * What needs settling: vine's own conflicts view (apps/src/views/Conflicts.tsx), the one an agent shows
 * in a chat. Its "ask my agent to help settle it" goes to this page's chat (`onAsk`).
 */
export function ConflictsTab({ vine, context, data, onAsk }: { vine: Vine; context: string; data: ContextData; onAsk(text: string): void }) {
  const tool = "conflicts";
  const title = "Conflicts";
  return <Conflicts b={workerBridge(vine, context, viewData(context, tool, title, {}, data.conflicts), { wrap: { tool, title }, say: onAsk })} />;
}
