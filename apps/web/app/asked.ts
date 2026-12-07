// The questions the graph page can put to the context with its Cypher shown
// (ShowCypher.tsx). Each is one of the model's read tools, run as an agent would
// run it; the Cypher is the tool's own, from models/temporal-claims/tools.yaml.
import type { Row } from "./vine.js";

export interface Asked {
  key: string;
  /** What a person would ask. */
  question: string;
  /** The read tool that answers it. */
  tool: string;
  /** Which relationships the answer comes from. */
  how: string;
}

export const QUESTIONS: readonly Asked[] = [
  { key: "beliefs", question: "What does the group believe now?", tool: "beliefs", how: "Claims that no current claim REPLACES." },
  { key: "conflicts", question: "Where does it disagree?", tool: "conflicts", how: "CONTRADICTS between two claims that are both still current." },
  { key: "open", question: "Which questions are still open?", tool: "open_questions", how: "Questions that no current claim ANSWERS." },
  { key: "basis", question: "What does a decision rest on?", tool: "basis", how: "SUPPORTS followed back up to six steps, each piece of evidence tested against REPLACES and CONTRADICTS." },
];

/**
 * The Cypher worth showing for a tool: its steps without the ones that only check the input
 * (they return `_error`). A tool with nothing else shows them all.
 */
export function shownSteps(steps: readonly string[]): string[] {
  const asks = steps.filter((c) => !/\bAS\s+_error\s*$/.test(c.trim()));
  return (asks.length ? asks : steps).map((c) => c.trim());
}

/**
 * The claim to ask `basis` about: the newest current claim that another current claim supports.
 * `beliefs` is what the tool of that name returned, newest first.
 */
export function restedOn(beliefs: readonly Row[]): Row | undefined {
  const supported = new Set(beliefs.flatMap((c) => (Array.isArray(c.supports) ? c.supports.map(String) : [])));
  return beliefs.find((c) => supported.has(String(c.id)));
}

/** How a piece of evidence stands, from a `basis` row: the first of these that is true. */
export function standing(row: Row): "withdrawn" | "replaced" | "contradicted" | "stands" {
  if (row.withdrawn) return "withdrawn";
  if (Array.isArray(row.replaced_by) && row.replaced_by.length) return "replaced";
  if (Array.isArray(row.contradicted_by) && row.contradicted_by.length) return "contradicted";
  return "stands";
}
