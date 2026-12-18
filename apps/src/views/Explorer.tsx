// The graph explorer: the graph as it stood at a moment, as a node-link
// picture. Works for any model: labels and relationship types come from the
// snapshot's schema. Each label is a node kind with its own shape (and the
// data palette's colour in model order); each relationship type is a link
// kind, named on the link and in the legend. Ended (withdrawn) items are
// dashed, with the reason in their description.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert } from "@squonkstack/ui/alert";
import { Badge } from "@squonkstack/ui/badge";
import { Button } from "@squonkstack/ui/button";
import { Card } from "@squonkstack/ui/card";
import { EmptyState } from "@squonkstack/ui/empty-state";
import { Grid } from "@squonkstack/ui/grid";
import { Heading } from "@squonkstack/ui/heading";
import { HStack } from "@squonkstack/ui/hstack";
import { ExploreIcon, HelpIcon, QuoteIcon, ReplyIcon, SearchIcon, UserIcon } from "@squonkstack/ui/icon";
import { LinkButton } from "../linkbutton";
import type { Panel } from "../panel";
import {
  NetworkGraph,
  NetworkGraphLegend,
  type NetworkGraphHiddenKinds,
  type NetworkGraphLink,
  type NetworkGraphLinkKinds,
  type NetworkGraphNode,
  type NetworkGraphNodeKinds,
  type NetworkGraphNodeShape,
} from "@squonkstack/ui/network-graph";
import { ScrollBox } from "@squonkstack/ui/scroll-box";
import { Spinner } from "@squonkstack/ui/spinner";
import { Split } from "@squonkstack/ui/split";
import { Text } from "@squonkstack/ui/text";
import { TextField } from "@squonkstack/ui/text-field";
import { VStack } from "@squonkstack/ui/vstack";
import { usePoll, when, type Bridge } from "../bridge";
import { wholeExplorer, type ExplorerPage } from "../contexts/pages.js";
import { asOfLabel, scrubber } from "./scrub";

interface SNode {
  id: string;
  key: string;
  label: string;
  title: string;
  ended: boolean;
  props: Record<string, unknown>;
}
interface SEdge {
  type: string;
  source: string;
  target: string;
  props: Record<string, unknown>;
}
interface Snapshot {
  graph: string;
  at: string;
  where: string;
  schema: { nodes: { label: string }[]; relationships: { type: string; description: string }[]; time: { recorded: string; ended?: string } | null };
  nodes: SNode[];
  edges: SEdge[];
  truncated: boolean;
}

// One shape per label, in model order, so kinds differ by more than colour.
const SHAPES: NetworkGraphNodeShape[] = ["circle", "square", "diamond", "triangle", "hexagon"];
// Icons for the labels of the built-in model; other models' labels go without.
const ICONS: Record<string, ReactNode> = {
  Claim: <QuoteIcon />,
  Question: <HelpIcon />,
  Reply: <ReplyIcon />,
  Person: <UserIcon />,
};

/** True when the view is wide enough to put the details beside the graph. */
function useWide(min = 640) {
  const query = `(min-width: ${min}px)`;
  const get = () => typeof matchMedia !== "function" || matchMedia(query).matches;
  const [wide, setWide] = useState(get);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia(query);
    const on = () => setWide(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return wide;
}

const short = (s: string, n = 28) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Why an ended node is dashed: "ended", with its reason when it has one. */
function endedNote(n: SNode): string {
  const reasonKey = Object.keys(n.props).find((k) => /reason$/.test(k));
  const reason = reasonKey ? n.props[reasonKey] : undefined;
  return typeof reason === "string" && reason ? `ended: ${reason}` : "ended";
}

// How the Claims and Questions relationships are drawn, so agreement, conflict
// and replacement can be told apart at a glance. Any other model's
// relationships take a colour each from the series palette.
const LINK_STYLE: Record<string, { tone?: string; variant?: "solid" | "dashed"; thickness?: number }> = {
  SUPPORTS: { tone: "success", thickness: 2 },
  CONTRADICTS: { tone: "error", variant: "dashed", thickness: 2.5 },
  REPLACES: { tone: "warning", thickness: 2 },
  ANSWERS: { tone: "info", thickness: 2 },
  ABOUT: { tone: "neutral", variant: "dashed" },
  REPLIES_TO: { tone: "neutral" },
};

const struck = { textDecoration: "line-through" } as const;
/** An item's ids, keys and signatures: what an agent or a query needs, and a person rarely does. */
const TECHNICAL = /^(id|key|author|change|sig|signature|embedding)$|_(id|key)$/;

/**
 * `fill` is for a host that gives the explorer a panel of its own (the browser app's graph panel): it leaves out
 * the heading, which the panel already says, and the graph takes the panel's height instead of a fixed one.
 */
export function Explorer({ b, open, fill = false }: { b: Bridge; open?: (p: Panel) => void; fill?: boolean }) {
  const [snap, setSnap] = useState(b.data as Snapshot | undefined);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string>();
  const [hidden, setHidden] = useState<NetworkGraphHiddenKinds>({ nodes: [], links: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [range, setRange] = useState<{ min: number; max: number }>();
  const [at, setAt] = useState<number>();
  const wide = useWide();

  // The tool call that opened the view gives the first page of a large graph: the rest is fetched here.
  useEffect(() => {
    if (!b.data) return;
    const first = b.data as Snapshot & ExplorerPage;
    setSnap(first);
    if (b.canCall && (first.pages ?? 1) > 1)
      void wholeExplorer(first, (tool, args) => b.call(tool, args))
        .then((all) => all && setSnap(all))
        .catch((e: Error) => setError(e.message));
  }, [b.data]);

  // The time range: the history in the latest "now" snapshot, from its first
  // event to its last (so old data isn't squeezed into a corner of the slider).
  useEffect(() => {
    if (!snap || at) return;
    const t = snap.schema.time;
    const times = t
      ? snap.nodes.flatMap((n) => [n.props[t.recorded], t.ended ? n.props[t.ended] : undefined]).map((v) => Date.parse(String(v ?? ""))).filter((v) => !Number.isNaN(v))
      : [];
    if (times.length) setRange({ min: Math.min(...times), max: Math.max(...times) });
  }, [snap, at]);

  const nodeKinds = useMemo<NetworkGraphNodeKinds>(() => {
    const k: NetworkGraphNodeKinds = {};
    snap?.schema.nodes.forEach((n, i) => {
      k[n.label] = { label: n.label, shape: SHAPES[i % SHAPES.length], icon: ICONS[n.label] };
    });
    return k;
  }, [snap?.schema]);
  const linkKinds = useMemo<NetworkGraphLinkKinds>(() => {
    const k: NetworkGraphLinkKinds = {};
    snap?.schema.relationships.forEach((r, i) => {
      k[r.type] = LINK_STYLE[r.type] ? { label: r.type, ...LINK_STYLE[r.type] } : { label: r.type, slot: (((i % 8) + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8) };
    });
    return k;
  }, [snap?.schema]);

  const q = filter.trim().toLowerCase();
  const matches = (n: SNode) => !q || n.title.toLowerCase().includes(q) || n.key.toLowerCase().includes(q);

  // What the graph draws: the snapshot's items (narrowed by the filter), with
  // ids that stay the same across snapshots so items keep their place while
  // the time slider replays history.
  const { gNodes, gLinks } = useMemo(() => {
    const shown = (snap?.nodes ?? []).filter(matches);
    const ids = new Set(shown.map((n) => n.id));
    const gNodes: NetworkGraphNode[] = shown.map((n) => ({
      id: n.id,
      label: n.title,
      kind: n.label,
      variant: n.ended ? "dashed" : "solid",
      description: n.ended ? endedNote(n) : undefined,
    }));
    const gLinks: NetworkGraphLink[] = (snap?.edges ?? [])
      .filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => ({ source: e.source, target: e.target, kind: e.type }));
    return { gNodes, gLinks };
  }, [snap, q]);

  // While showing "now", keep up with changes arriving from other members (a replayed moment stays as it is).
  usePoll(() => {
    if (b.canCall && at === undefined && !busy) void load();
  }, 2500, [b.canCall, at, busy]);

  // Loads go through one scrubber, so the graph follows the time slider while
  // it is dragged and a slow reply for an older moment never replaces a newer one.
  const bRef = useRef(b);
  bRef.current = b;
  const scrub = useMemo(
    () =>
      scrubber(
        async (when) => {
          setError(undefined);
          const call = <R,>(tool: string, args: Record<string, unknown>) => bRef.current.call<R>(tool, args);
          const first = await call<Snapshot & ExplorerPage>("open_view", { view: "explorer", ...(when ? { at: new Date(when).toISOString() } : {}) });
          // Changed between pages: show the first page now, and the next poll reads it whole.
          return (await wholeExplorer(first, call)) ?? first;
        },
        { show: setSnap, fail: (e) => setError(e.message), busy: setBusy },
      ),
    [],
  );
  useEffect(() => () => scrub.cancel(), [scrub]);
  const load = (when?: number) => scrub.now(when);

  if (!snap)
    return (
      <HStack gap="sm" align="center">
        <Spinner label="Loading the graph" />
        <Text tone="muted">Loading the graph…</Text>
      </HStack>
    );
  const nodeById = new Map(snap.nodes.map((n) => [n.id, n]));
  const listed = snap.nodes.filter(matches);
  const sel = snap.nodes.find((n) => n.id === selected);

  const toolbar = (
    <VStack gap="sm">
      <HStack gap="sm" align="center">
        <div style={{ flex: 1, minWidth: 0 }}>
          <TextField placeholder="Filter items" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter items" fullWidth />
        </div>
        {/* Only while an earlier moment is shown: with nothing to go back from, the button did nothing. */}
        {at !== undefined && (
          <Button variant="secondary" disabled={busy} onClick={() => (setAt(undefined), void load())}>
            Back to now
          </Button>
        )}
        {open && <Button onClick={() => open("contexts")}>Open context</Button>}
      </HStack>
      {range && range.max > range.min && (
        <HStack gap="sm" align="center">
          <Text as="span" tone="muted">
            As of
          </Text>
          <input
            type="range"
            min={range.min}
            max={range.max}
            step={Math.max(1, Math.round((range.max - range.min) / 200))}
            value={at ?? range.max}
            onChange={(e) => {
              const v = Number(e.target.value);
              setAt(v);
              scrub.move(v);
            }}
            onPointerUp={(e) => at !== undefined && void load(Number(e.currentTarget.value))}
            onKeyUp={(e) => at !== undefined && void load(Number(e.currentTarget.value))}
            aria-label="Show the graph as it stood at this time"
            style={{ flex: 1, minWidth: 0, width: "100%", margin: 0, accentColor: "var(--squonk-colors-primary)" }}
          />
          <Text as="span" align="end" style={{ minWidth: "10em", fontVariantNumeric: "tabular-nums" }}>
            {at ? asOfLabel(at, range.max - range.min) : "now"}
          </Text>
        </HStack>
      )}
    </VStack>
  );

  // What a person reads first (who, when, where from); the ids and keys an agent or a query needs are folded away below.
  const props = sel ? Object.entries(sel.props).filter(([k, v]) => v !== null && v !== undefined && v !== "" && k !== "text") : [];
  const shown = props.filter(([k]) => !TECHNICAL.test(k));
  const technical = props.filter(([k]) => TECHNICAL.test(k));
  const facts = (list: [string, unknown][]) => (
    <Grid as="dl" columns="max-content minmax(0, 1fr)" gap="xs" style={{ margin: 0, fontSize: "var(--squonk-roles-type-small)" }}>
      {list.map(([k, v]) => (
        <div key={k} style={{ display: "contents" }}>
          <Text as="dt" tone="secondary">
            {k.replace(/_/g, " ")}
          </Text>
          <Text as="dd" style={{ margin: 0, overflowWrap: "anywhere" }}>
            {typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) ? when(v) : String(v)}
          </Text>
        </div>
      ))}
    </Grid>
  );
  const links = sel ? snap.edges.filter((e) => e.source === sel.id || e.target === sel.id) : [];

  const details = sel ? (
    <Card variant="outlined">
      <VStack gap="sm">
        <Split align="center">
          <HStack gap="xs" align="center" wrap>
            <Badge variant="subtle">{sel.label}</Badge>
            {sel.ended && <Badge variant="outline">ended</Badge>}
          </HStack>
          <Button variant="ghost" onClick={() => setSelected(undefined)}>
            Close
          </Button>
        </Split>
        <Text tone={sel.ended ? "muted" : undefined} style={sel.ended ? struck : undefined}>
          {sel.title}
        </Text>
        {facts(shown)}
        {technical.length > 0 && (
          <details>
            <summary style={{ cursor: "pointer", color: "var(--squonk-colors-text-secondary)", fontSize: "var(--squonk-roles-type-small)" }}>Ids and signature</summary>
            <div style={{ paddingBlockStart: "var(--squonk-spacing-xs)", fontSize: "var(--squonk-roles-type-small)" }}>{facts(technical)}</div>
          </details>
        )}
        <Heading as="h3" level={6}>Links</Heading>
        {links.length === 0 && <Text tone="muted">Not linked to anything yet.</Text>}
        <VStack gap="xs">
          {links.map((e, i) => {
              const out = e.source === sel.id;
              const other = nodeById.get(out ? e.target : e.source);
              return (
                <LinkButton key={i}  style={{ textAlign: "start" }} onClick={() => other && setSelected(other.id)}>
                  <Text as="span" tone="muted">
                    {out ? `${e.type} →` : `← ${e.type}`}
                  </Text>{" "}
                  {other ? short(other.title, 60) : "?"}
                </LinkButton>
              );
            })}
        </VStack>
      </VStack>
    </Card>
  ) : (
    <Card variant="outlined">
      <VStack gap="sm">
        <Heading as="h2" level={5}>
          Items{" "}
          {q && (
            <Text as="span" tone="muted">
              ({listed.length})
            </Text>
          )}
        </Heading>
        {listed.length === 0 ? (
          <Text tone="muted">No items match.</Text>
        ) : (
          <ScrollBox maxHeight={fill ? "none" : "360px"}>
            <VStack gap="xs" style={{ fontSize: "var(--squonk-roles-type-small)" }}>
              {listed.slice(0, 100).map((n) => (
                <LinkButton key={n.id}  variant="inherit" underline="hover" style={{ textAlign: "start" }} onClick={() => setSelected(n.id)}>
                  <Text as="span" tone="muted">
                    {n.label}
                  </Text>{" "}
                  <Text as="span" tone={n.ended ? "muted" : undefined} style={n.ended ? struck : undefined}>
                    {short(n.title, 80)}
                  </Text>
                </LinkButton>
              ))}
            </VStack>
          </ScrollBox>
        )}
      </VStack>
    </Card>
  );

  return (
    // In a panel of its own, wide: the graph and the details share the panel's height, and the details scroll.
    // Narrow: the details go under the graph and the whole panel scrolls.
    <VStack gap="md" style={fill ? { height: "100%", minHeight: 0, ...(wide ? {} : { overflowY: "auto" }) } : undefined}>
      {!fill && (
        <Heading as="h1" level={3}>
          {snap.where.replace(/^./, (c) => c.toUpperCase())}{" "}
          <Text as="span" tone="muted">
            · {snap.nodes.length} items, {snap.edges.length} links
          </Text>
        </Heading>
      )}

      {toolbar}

      <Grid columns={wide ? `minmax(0, 1fr) ${fill ? "320px" : "260px"}` : 1} gap="md" style={fill && wide ? { flex: 1, minHeight: 0, gridTemplateRows: "minmax(0, 1fr)" } : undefined}>
        <VStack gap="sm" style={fill && wide ? { minHeight: 0, height: "100%" } : undefined}>
          <div style={fill && wide ? { flex: 1, minHeight: 240 } : { height: fill ? 360 : 420 }}>
            <NetworkGraph
              label={`Graph of ${snap.nodes.length} items and ${snap.edges.length} links in ${snap.where}${at ? ", as it stood at the chosen time" : ""}`}
              style={{ height: "100%" }}
              nodes={gNodes}
              links={gLinks}
              nodeKinds={nodeKinds}
              linkKinds={linkKinds}
              hiddenKinds={hidden}
              selectedId={selected ?? null}
              onSelectionChange={(id) => setSelected(id ?? undefined)}
              hoverHighlight="neighbours"
              autoFit={!!q}
              settleOnChange={!!q}
              maxFitZoom={q ? 1.75 : undefined}
              allowFullscreen
              fullscreenToolbar={toolbar}
              fullscreenAside={details}
              empty={
                <EmptyState
                  icon={snap.nodes.length === 0 ? <ExploreIcon /> : <SearchIcon />}
                  title={snap.nodes.length === 0 ? `Nothing in the graph ${at ? "at that time" : "yet"}.` : "No items match."}
                />
              }
            />
          </div>
          <NetworkGraphLegend nodeKinds={nodeKinds} linkKinds={linkKinds} nodes={gNodes} links={gLinks} hiddenKinds={hidden} onHiddenKindsChange={setHidden} />
          {snap.schema.time?.ended && (
            <Text tone="muted">A dashed outline means ended.</Text>
          )}
          {snap.truncated && <Text tone="muted">Showing the most recent items only.</Text>}
        </VStack>

        {fill && wide ? <div style={{ minHeight: 0, overflowY: "auto" }}>{details}</div> : details}
      </Grid>
      {error && <Alert tone="error">{error}</Alert>}
    </VStack>
  );
}
