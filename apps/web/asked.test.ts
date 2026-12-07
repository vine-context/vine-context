// What the graph page's "Show the Cypher" asks, and which Cypher it shows (app/asked.ts).
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { QUESTIONS, restedOn, shownSteps, standing } from "./app/asked.js";

test("every question names a read tool the model has", () => {
  const tools = parse(readFileSync(new URL("../../models/temporal-claims/tools.yaml", import.meta.url), "utf8")).tools as { name: string; kind: string }[];
  for (const q of QUESTIONS) expect(tools.find((t) => t.name === q.tool)?.kind, q.tool).toBe("read");
});

test("shows a tool's query, not the step that only checks its input", () => {
  const check = "OPTIONAL MATCH (c:Claim {id: $id})\nRETURN CASE WHEN c IS NULL THEN 'No claim ' + $id + '.' END AS _error\n";
  const ask = "MATCH p = (e:Claim)-[:SUPPORTS*1..6]->(c:Claim {id: $id})\nRETURN e.id AS id\n";
  expect(shownSteps([check, ask])).toEqual([ask.trim()]);
  expect(shownSteps([check])).toEqual([check.trim()]);
});

test("asks what the newest supported claim rests on", () => {
  const beliefs = [
    { id: "c_3", supports: [] },
    { id: "c_2", supports: ["c_1"] },
    { id: "c_1", supports: [] },
    { id: "c_0", supports: ["c_1", "c_2"] },
  ];
  expect(restedOn(beliefs)?.id).toBe("c_2");
  expect(restedOn([{ id: "c_9", supports: [] }])).toBeUndefined();
});

test("says how a piece of evidence stands", () => {
  expect(standing({ withdrawn: true, replaced_by: ["c_2"] })).toBe("withdrawn");
  expect(standing({ withdrawn: false, replaced_by: ["c_2"], contradicted_by: ["c_3"] })).toBe("replaced");
  expect(standing({ replaced_by: [], contradicted_by: ["c_3"] })).toBe("contradicted");
  expect(standing({ replaced_by: [], contradicted_by: [] })).toBe("stands");
});
