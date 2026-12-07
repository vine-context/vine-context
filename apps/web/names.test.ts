// The name a new browser starts with, and the first-visit question that asks for the person's own.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NAME_RE } from "../../src/core/identity.js";
import { ADJECTIVES, ANIMALS, distinctInitials, isSillyName, NAME_CHOSEN, needsName, randomSillyName, SILLY_NAMES, startingName } from "./app/names.js";
import { NameForm } from "./app/SettingsArea.js";
import type { Vine } from "./app/vine.js";

const valid = (n: string) => NAME_RE.test(n);
// The form's row asks how wide the page is: here, as wide as a computer's.
(globalThis as { matchMedia?: unknown }).matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
/** A Storage with nothing in it but what a test puts there. */
function storage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

describe("the starting name", () => {
  it("is a silly name: a word and an animal with the same first letter, from a long list", () => {
    expect(SILLY_NAMES.length).toBeGreaterThanOrEqual(200);
    expect(new Set(SILLY_NAMES).size).toBe(SILLY_NAMES.length);
    for (const l of Object.keys(ADJECTIVES)) expect(ANIMALS[l]?.length).toBeGreaterThan(0);
    for (const n of SILLY_NAMES) {
      expect(valid(n)).toBe(true);
      const [a, b] = n.split(" ");
      expect(a![0]).toBe(b![0]);
    }
    expect(SILLY_NAMES).toContain("Zany Zebra");
    expect(SILLY_NAMES).toContain("Emotional Emu");
  });

  it("is picked at random", () => {
    expect(randomSillyName(() => 0)).toBe("Agile Aardvark");
    expect(randomSillyName(() => 0.9999)).toBe("Zippy Zorilla");
    const seen = new Set(Array.from({ length: 200 }, () => randomSillyName()));
    expect(seen.size).toBeGreaterThan(50);
    for (const n of seen) expect(isSillyName(n)).toBe(true);
  });

  it("is the name chosen in this browser when there is one", () => {
    expect(startingName("  Aroha  ", valid)).toBe("Aroha");
  });

  it("is a random silly name when nothing valid was chosen", () => {
    for (const chosen of [undefined, "", "   ", "-bad", "x".repeat(41)]) expect(isSillyName(startingName(chosen, valid))).toBe(true);
  });

  it("is never a name someone else in the context has", () => {
    expect(startingName("Craigslist", valid, ["Craigslist"], () => 0)).toBe("Agile Aardvark");
    expect(startingName(undefined, valid, ["Agile Aardvark"], () => 0)).toBe(SILLY_NAMES.find((n) => n !== "Agile Aardvark"));
  });
});

describe("the first-visit question", () => {
  it("is asked of a browser that has never used vine", () => {
    expect(needsName(storage(), false)).toBe(true);
  });

  it("is not asked again once a name was chosen", () => {
    expect(needsName(storage({ [NAME_CHOSEN]: "Aroha" }), false)).toBe(false);
  });

  it("is not asked of a browser that used vine before the question existed, and stays answered", () => {
    const s = storage();
    expect(needsName(s, true)).toBe(false);
    expect(s.m.get(NAME_CHOSEN)).toBe("");
    expect(needsName(s, false)).toBe(false);
  });

  it("offers the random name, ready to keep with Continue", () => {
    const html = renderToStaticMarkup(createElement(NameForm, { vine: {} as Vine, name: "Aroha", first: true, onSaved: () => undefined }));
    expect(html).toContain('value="Aroha"');
    expect(html).toMatch(/<button[^>]*type="submit"(?![^>]*disabled)[^>]*>.*Continue/s);
    expect(html).toMatch(/type your own/);
  });

  it("still won't save an unchanged name from Settings", () => {
    const html = renderToStaticMarkup(createElement(NameForm, { vine: {} as Vine, name: "Aroha", onSaved: () => undefined }));
    expect(html).toMatch(/<button[^>]*disabled[^>]*>.*Save/s);
  });
});

describe("initials", () => {
  it("tells apart names that would show the same ones", () => {
    const apart = distinctInitials(["Wise Weka", "Craigslist", "Craigosaurus Rex", "Craiginator"]);
    expect(Object.fromEntries(apart)).toEqual({ Craigslist: "CS", "Craigosaurus Rex": "CO", Craiginator: "CI" });
  });
  it("leaves names alone that already differ, or that have nothing after what they share", () => {
    expect(distinctInitials(["Ana Lima", "Ben Okafor"]).size).toBe(0);
    expect(Object.fromEntries(distinctInitials(["Craig", "Craigslist"]))).toEqual({ Craigslist: "CS" });
  });
});
