// Whether two claims say the same thing, judged by their words alone.

import { contentWords } from "./embed.js";

/** A current claim that a new one repeats. */
export interface Repeat {
  id: string;
  text: string;
  recorded_by: string;
  recorded_at: string;
  match: "same" | "close";
}

/**
 * The share of words two claims need in common to be called close. In the two
 * example stories (55 claims) only one pair reaches it, and those two do
 * give rival versions of one fact.
 */
export const CLOSE = 0.5;

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** The same words in the same order. Every word counts here: "is safe" and "is not safe" differ. */
export const sameWords = (a: string, b: string): boolean => words(a).join(" ") === words(b).join(" ");

/** The words both texts use, as a share of all the words either uses, common words aside. Fewer than three shared is 0. */
export function sharedWords(a: string, b: string): number {
  const x = new Set(contentWords(a));
  const y = new Set(contentWords(b));
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared < 3 ? 0 : shared / (x.size + y.size - shared);
}

/** What the agent should do about it. Close claims may differ in the one word that matters, so it has to read both. */
export function repeatNote(id: string, r: Repeat): string {
  const link = (relation: string) => `link with from ${id}, relation ${relation}, to ${r.id}`;
  return r.match === "same"
    ? `Recorded, but ${r.recorded_by}'s claim ${r.id} already says this. If the new claim backs it up, ${link("SUPPORTS")}. If it adds nothing, withdraw ${id}.`
    : `Recorded, but it is close to ${r.recorded_by}'s claim ${r.id}: "${r.text}". Compare the two. If they agree, ${link("SUPPORTS")}. If the new one corrects it, use REPLACES; if they can't both be true, CONTRADICTS. If it adds nothing, withdraw ${id}.`;
}
