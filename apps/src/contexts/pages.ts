import type { Activity, NoContext } from "./logic.js";

type Snap = NonNullable<Activity["snapshot"]>;
/** One page of a snapshot, as `recent` and `open_view` give it with `snapshot_page`. */
export type SnapshotPage = Snap & { page?: number; pages?: number; stamp?: string };

/** True when this activity holds only the first page of a larger snapshot. */
export const morePages = (r: Activity | NoContext): boolean => {
  if (r.context === null) return false;
  const s = r.snapshot as SnapshotPage | undefined;
  return !!s && s.pages !== undefined && s.pages > 1;
};

/**
 * A context's activity with its whole snapshot, fetched in pages, since a host
 * may refuse a large tool result. Page 0 rides with the activity; the rest are
 * fetched only when the snapshot changed since `held`. An older server ignores
 * `snapshot_page` and answers with the whole snapshot, used as it is.
 */
export async function fetchActivity(
  call: <T>(tool: string, args: Record<string, unknown>) => Promise<T>,
  which: string | null,
  held?: { context: string; stamp: string; snapshot: Snap },
): Promise<{ activity: Activity | NoContext; held?: { context: string; stamp: string; snapshot: Snap } }> {
  const r = await call<Activity | NoContext>("recent", { activity: true, limit: 40, snapshot: true, snapshot_page: 0, ...(which ? { context: which } : {}) });
  if (r.context === null) return { activity: r };
  const first = r.snapshot as SnapshotPage | undefined;
  if (!first || first.pages === undefined || first.stamp === undefined) return { activity: r };
  if (held && held.context === r.context && held.stamp === first.stamp) return { activity: { ...r, snapshot: held.snapshot }, held };
  const nodes = [...first.nodes];
  const edges = [...first.edges];
  for (let page = 1; page < first.pages; page++) {
    const more = await call<{ snapshot?: SnapshotPage }>("recent", { activity: true, snapshot: true, snapshot_page: page, context: r.context });
    const p = more?.snapshot;
    if (!p || !Array.isArray(p.nodes) || !Array.isArray(p.edges)) throw new Error("A page of the context couldn't be read.");
    // It changed between pages: keep what is shown, and the next poll reads it afresh.
    if (p.stamp !== first.stamp) return { activity: { ...r, snapshot: held && held.context === r.context ? held.snapshot : first }, held };
    nodes.push(...p.nodes);
    edges.push(...p.edges);
  }
  const snapshot = { nodes, edges, truncated: first.truncated };
  return { activity: { ...r, snapshot }, held: { context: r.context, stamp: first.stamp, snapshot } };
}

/** The explorer's snapshot as `open_view` gives it: one page, and how to ask for the others. */
export type ExplorerPage = SnapshotPage & { at?: string; limit?: number };

/**
 * The explorer's whole snapshot from its first page: the later pages are asked
 * for at the first page's moment, so they come from the same snapshot. Undefined
 * when it changed between pages; the caller keeps what it shows and tries later.
 * A page from an older server, with no `pages`, is the whole snapshot.
 */
export async function wholeExplorer<T extends ExplorerPage>(first: T, call: <R>(tool: string, args: Record<string, unknown>) => Promise<R>): Promise<T | undefined> {
  if (first.pages === undefined || first.pages <= 1) return first;
  const nodes = [...first.nodes];
  const edges = [...first.edges];
  for (let page = 1; page < first.pages; page++) {
    const p = await call<ExplorerPage>("open_view", { view: "explorer", page, ...(first.at ? { at: first.at } : {}), ...(first.limit ? { limit: first.limit } : {}) });
    if (!p || !Array.isArray(p.nodes) || !Array.isArray(p.edges)) throw new Error("A page of the graph couldn't be read.");
    if (p.stamp !== first.stamp) return undefined;
    nodes.push(...p.nodes);
    edges.push(...p.edges);
  }
  return { ...first, nodes, edges, page: 0, pages: 1 };
}
