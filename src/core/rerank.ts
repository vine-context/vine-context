// A reranker for search results: a small cross-encoder run on the CPU by the
// same Rust addon as the sentence model (native/embedder).
//
// Search finds candidates by fusing a vector index and a full-text index. The
// embedder turns the question and each claim into vectors apart from one
// another; a cross-encoder reads the question and one result together and says
// how well the result answers it, which is slower and sharper. So it only
// reorders the handful search already found (a tool's `rerank` in tools.yaml).
//
// The model is the two-layer TinyBERT MS MARCO cross-encoder, int8, about 5 MB,
// the one the browser app uses (apps/web/platform/rerank.ts). On a real context
// it put the right claim first 14 times of 20, against 10 for search alone.
//
// It is optional: an embedder package from before it, a machine without the
// package, or VINE_RERANK=off leaves search in its own order.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { embedderDir } from "./embed.js";

export interface Reranker {
  readonly name: string;
  /** A score for each text against the query: higher answers it better. */
  score(query: string, texts: string[]): number[];
}

export const RERANKER = { name: "ms-marco-TinyBERT-L-2-v2-int8", dir: "ms-marco-TinyBERT-L-2-v2", file: "model_quantized.onnx" };

/** Query and text together are cut at this many tokens; a claim and a question fit well inside. */
const MAX_TOKENS = 256;

interface NativeReranker {
  score(query: string, texts: string[]): Float32Array;
}

/** The cross-encoder in the native addon, loaded on its first use. */
export class ModelReranker implements Reranker {
  readonly name = RERANKER.name;
  private model?: NativeReranker;

  constructor(private readonly dir = embedderDir()) {
    const missing = [join(dir, "embedder.node"), join(dir, "models", RERANKER.dir, RERANKER.file), join(dir, "models", RERANKER.dir, "tokenizer.json")].filter(
      (f) => !existsSync(f),
    );
    if (missing.length) throw new Error(`The reranker is not installed on this machine (missing ${missing[0]}).`);
  }

  score(query: string, texts: string[]): number[] {
    if (!texts.length) return [];
    this.model ??= this.load();
    return Array.from(this.model.score(query, texts));
  }

  private load(): NativeReranker {
    const addon = createRequire(import.meta.url)(join(this.dir, "embedder.node")) as {
      Reranker?: new (dir: string, file: string, maxTokens: number) => NativeReranker;
    };
    if (!addon.Reranker) throw new Error("This embedder package's addon has no reranker; update vine to get one.");
    return new addon.Reranker(join(this.dir, "models", RERANKER.dir), RERANKER.file, MAX_TOKENS);
  }
}

/**
 * The reranker this machine has, or undefined. VINE_RERANK=off turns it off.
 * A reranker that fails to load is reported once and then left out.
 */
export function defaultReranker(log?: (msg: string) => void, env: NodeJS.ProcessEnv = process.env): Reranker | undefined {
  if (/^(off|0|false|no)$/i.test(env.VINE_RERANK ?? "")) return undefined;
  let model: ModelReranker;
  try {
    model = new ModelReranker();
  } catch {
    return undefined;
  }
  let failed = false;
  return {
    name: model.name,
    score(query, texts) {
      if (failed) throw new Error("reranker unavailable");
      try {
        return model.score(query, texts);
      } catch (e) {
        failed = true;
        log?.(`search reranker: ${(e as Error).message}. Search keeps its own order.`);
        throw e;
      }
    },
  };
}

/**
 * Reorders `rows` by the reranker's score of each row's `textField` against
 * `query`, best first, and keeps `limit`. Each row gains a `rerank` score.
 * If scoring fails, the rows keep search's order.
 */
export function rerankRows<T extends Record<string, unknown>>(reranker: Reranker, query: string, rows: T[], textField: string, limit: number): (T & { rerank?: number })[] {
  if (rows.length < 2) return rows.slice(0, limit);
  let scores: number[];
  try {
    scores = reranker.score(
      query,
      rows.map((r) => String(r[textField] ?? "")),
    );
  } catch {
    return rows.slice(0, limit);
  }
  return rows
    .map((r, i) => ({ r, i, s: scores[i] ?? Number.NEGATIVE_INFINITY }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map(({ r, s }) => ({ ...r, rerank: Math.round(s * 1000) / 1000 }));
}
