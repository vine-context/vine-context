// "Show the Cypher": the questions a context answers, each with the Cypher
// Relate ran for it and what came back.
//
// The graph page draws the context; this shows how it is asked. Each question
// is one of the model's read tools, run here as an agent would run it, on the
// Relate store in this tab. The Cypher is the tool's own, from the model's
// tools.yaml, with its fragments (what makes a claim current) written out.
import { Alert } from "@squonkstack/ui/alert";
import { Badge } from "@squonkstack/ui/badge";
import { Button } from "@squonkstack/ui/button";
import { Code } from "@squonkstack/ui/code";
import { HStack } from "@squonkstack/ui/hstack";
import { Modal } from "@squonkstack/ui/modal";
import { Spinner } from "@squonkstack/ui/spinner";
import { Text } from "@squonkstack/ui/text";
import { VStack } from "@squonkstack/ui/vstack";
import { useEffect, useState, type ReactNode } from "react";
import { QUESTIONS, restedOn, shownSteps, standing, type Asked } from "./asked.js";
import type { Row, Vine } from "./vine.js";

interface Answer {
  key: string;
  /** The tool's Cypher, without the steps that only check its input. */
  steps: string[];
  rows: Row[];
  /** How long Relate took to answer, in milliseconds. */
  ms: number;
  /** The claim `basis` was asked about. */
  subject?: Row;
}

const STANDS: Record<ReturnType<typeof standing>, { label: string; tone: "neutral" | "error" }> = {
  stands: { label: "still stands", tone: "neutral" },
  replaced: { label: "replaced since", tone: "error" },
  withdrawn: { label: "withdrawn", tone: "error" },
  contradicted: { label: "contradicted, not settled", tone: "error" },
};

const by = (who: unknown) => (who ? ` (${String(who)})` : "");

/** One row of an answer, in words. */
function line(key: string, r: Row): ReactNode {
  if (key === "conflicts")
    return (
      <>
        {String(r.claim?.text ?? "")}
        {by(r.claim?.recorded_by)} <strong>contradicts</strong> {String(r.contradicts?.text ?? "")}
        {by(r.contradicts?.recorded_by)}
      </>
    );
  if (key === "basis") {
    const s = STANDS[standing(r)];
    return (
      <>
        <Badge tone={s.tone} variant="dot">
          {s.label}
        </Badge>{" "}
        {String(r.text ?? "")}
        {by(r.recorded_by)}, {Number(r.steps) === 1 ? "1 step back" : `${Number(r.steps)} steps back`}
      </>
    );
  }
  return (
    <>
      {String(r.text ?? "")}
      {by(r.recorded_by)}
    </>
  );
}

async function answer(vine: Vine, context: string, q: Asked): Promise<Answer> {
  const spec = await vine.ask<{ steps: string[] }>("cypher", { context, tool: q.tool });
  let args: Row = {};
  let subject: Row | undefined;
  if (q.tool === "basis") {
    subject = restedOn(await vine.call<Row[]>(context, "beliefs", { limit: 200 }));
    if (!subject) return { key: q.key, steps: shownSteps(spec.steps), rows: [], ms: 0 };
    args = { id: subject.id };
  }
  const started = performance.now();
  const rows = await vine.call<Row[]>(context, q.tool, args);
  return { key: q.key, steps: shownSteps(spec.steps), rows: Array.isArray(rows) ? rows : [], ms: Math.round(performance.now() - started), subject };
}

export function ShowCypherDialog({ open, onClose, vine, context }: { open: boolean; onClose(): void; vine: Vine; context: string }) {
  const [key, setKey] = useState(QUESTIONS[1]!.key);
  const [got, setGot] = useState<Answer>();
  const [error, setError] = useState<string>();
  const q = QUESTIONS.find((x) => x.key === key)!;

  useEffect(() => {
    if (!open) return;
    let stale = false;
    setError(undefined);
    answer(vine, context, q).then(
      (a) => !stale && setGot(a),
      (e) => !stale && setError(String(e?.message ?? e)),
    );
    return () => {
      stale = true;
    };
  }, [open, vine, context, q]);

  const current = got?.key === key ? got : undefined;
  return (
    <Modal className="vine-modal" open={open} onClose={onClose} title="Show the Cypher" size="lg">
      <VStack gap="md">
        <Text tone="secondary">
          {context} is a Relate graph inside this browser tab. Pick a question: Relate answers it here, with the Cypher below. Agents ask the same questions through tools that run these queries, so they never write Cypher themselves.
        </Text>
        <HStack gap="xs" wrap>
          {QUESTIONS.map((x) => (
            <Button key={x.key} variant={x.key === key ? "primary" : "secondary"} aria-pressed={x.key === key} onClick={() => setKey(x.key)}>
              {x.question}
            </Button>
          ))}
        </HStack>
        <Text>{q.how}</Text>
        {error && <Alert tone="error">{error}</Alert>}
        {!current && !error && <Spinner label="Asking Relate" />}
        {current && (
          <>
            {current.steps.map((c, i) => (
              <div key={i} style={{ maxHeight: "16rem", overflow: "auto" }}>
                <Code block>{c}</Code>
              </div>
            ))}
            <Text tone="muted" style={{ fontSize: "var(--squonk-roles-type-small)" }}>
              $at is not set, so T is the moment of the call{current.subject ? `; $id is "${String(current.subject.id)}"` : ""}. Set $at to a past moment and the same query answers as the graph stood then.
            </Text>
            {current.subject && (
              <Text>
                <strong>The decision:</strong> {String(current.subject.text ?? "")}
                {by(current.subject.recorded_by)}
              </Text>
            )}
            <Text>
              <strong>
                {current.rows.length === 1 ? "1 row" : `${current.rows.length} rows`}
                {current.rows.length ? ` in ${current.ms} ms` : ""}
              </strong>
              {current.rows.length === 0 && (q.tool === "basis" && !current.subject ? ": no current claim here rests on another yet." : ": nothing in this context matches.")}
            </Text>
            {current.rows.length > 0 && (
              <ol style={{ margin: 0, paddingInlineStart: "var(--squonk-spacing-lg)", maxHeight: "18rem", overflow: "auto" }}>
                {current.rows.map((r, i) => (
                  <li key={i} style={{ marginBlockEnd: "var(--squonk-spacing-xs)" }}>
                    <Text as="span">{line(current.key, r)}</Text>
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </VStack>
    </Modal>
  );
}
