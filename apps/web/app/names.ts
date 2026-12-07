// The name a browser starts with, and whether its person has chosen one yet.
// A new browser is given a silly name, an animal with a word that starts with
// the same letter (Zany Zebra), never a fixed one: it is only a suggestion, and
// the page asks for their own before they use it. Being silly, it can't be
// mistaken for a real person in the context (Craig, 5 Dec 2026).

/** Cheerful words, by first letter: each letter here has animals below. */
export const ADJECTIVES: Record<string, readonly string[]> = {
  A: ["Agile", "Amazing", "Artful", "Awesome"],
  B: ["Bashful", "Bouncy", "Brave", "Bubbly"],
  C: ["Cheeky", "Clever", "Cosmic", "Curious"],
  D: ["Dapper", "Daring", "Dizzy", "Dreamy"],
  E: ["Eager", "Electric", "Emotional", "Epic"],
  F: ["Fancy", "Fearless", "Fluffy", "Funky"],
  G: ["Gentle", "Giddy", "Glorious", "Groovy"],
  H: ["Happy", "Hasty", "Heroic", "Hungry"],
  I: ["Icy", "Inky", "Itchy"],
  J: ["Jazzy", "Jolly", "Jumpy"],
  K: ["Kind", "Kooky", "Knobbly"],
  L: ["Lanky", "Lively", "Lucky", "Lumpy"],
  M: ["Majestic", "Merry", "Mighty", "Mysterious"],
  N: ["Nifty", "Nimble", "Noble", "Nosy"],
  O: ["Odd", "Optimistic", "Outrageous"],
  P: ["Peppy", "Perky", "Plucky", "Puzzled"],
  Q: ["Quirky", "Quiet", "Quick"],
  R: ["Radiant", "Rowdy", "Rusty", "Rumbly"],
  S: ["Sassy", "Sleepy", "Snazzy", "Sparkly"],
  T: ["Tidy", "Timid", "Tiny", "Twirly"],
  U: ["Unruffled", "Upbeat", "Unusual"],
  V: ["Valiant", "Velvety", "Vivid"],
  W: ["Wacky", "Wiggly", "Wise", "Witty"],
  Y: ["Yappy", "Yawning", "Youthful"],
  Z: ["Zany", "Zappy", "Zesty", "Zippy"],
};

/** Animals, by first letter. */
export const ANIMALS: Record<string, readonly string[]> = {
  A: ["Aardvark", "Albatross", "Alpaca", "Axolotl"],
  B: ["Badger", "Bat", "Beaver", "Bison"],
  C: ["Capybara", "Chameleon", "Cheetah", "Crab"],
  D: ["Dingo", "Dolphin", "Donkey", "Duck"],
  E: ["Eagle", "Eel", "Elephant", "Emu"],
  F: ["Falcon", "Ferret", "Flamingo", "Fox"],
  G: ["Gecko", "Gibbon", "Giraffe", "Goose"],
  H: ["Hamster", "Hedgehog", "Hippo", "Hyena"],
  I: ["Ibis", "Iguana", "Impala"],
  J: ["Jackal", "Jaguar", "Jellyfish"],
  K: ["Kakapo", "Kangaroo", "Kiwi", "Koala"],
  L: ["Lemur", "Llama", "Lobster", "Lynx"],
  M: ["Manatee", "Meerkat", "Mole", "Moose"],
  N: ["Narwhal", "Newt", "Nightingale"],
  O: ["Octopus", "Otter", "Owl"],
  P: ["Panda", "Pelican", "Penguin", "Platypus"],
  Q: ["Quail", "Quokka", "Quoll"],
  R: ["Rabbit", "Raccoon", "Reindeer", "Rhino"],
  S: ["Seal", "Sloth", "Squid", "Swan"],
  T: ["Tapir", "Tiger", "Toucan", "Tuatara"],
  U: ["Umbrellabird", "Urchin", "Uakari"],
  V: ["Vicuna", "Viper", "Vulture"],
  W: ["Walrus", "Weka", "Wombat", "Wolf"],
  Y: ["Yak", "Yellowhammer"],
  Z: ["Zebra", "Zebu", "Zorilla"],
};

/** Every silly name there is: each word with each animal of its letter. */
export const SILLY_NAMES: readonly string[] = Object.keys(ADJECTIVES).flatMap((l) => ADJECTIVES[l]!.flatMap((a) => (ANIMALS[l] ?? []).map((b) => `${a} ${b}`)));
const SILLY = new Set(SILLY_NAMES);

/** Whether a name is one of the silly names, said whole rather than by its first word. */
export const isSillyName = (name: string) => SILLY.has(name);

/** A silly name picked at random: a letter first, so each letter is as likely. `random` is for tests. */
export function randomSillyName(random: () => number = Math.random): string {
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(random() * xs.length) % xs.length]!;
  const letter = pick(Object.keys(ADJECTIVES));
  return `${pick(ADJECTIVES[letter]!)} ${pick(ANIMALS[letter]!)}`;
}

/**
 * The name a new identity starts with: the one the person chose in this browser
 * if it is a valid name nobody in `taken` has, else a random silly name nobody has.
 */
export function startingName(chosen: string | undefined, valid: (n: string) => boolean, taken: Iterable<string> = [], random: () => number = Math.random): string {
  const used = new Set(taken);
  const n = chosen?.trim();
  if (n && valid(n) && !used.has(n)) return n;
  for (let i = 0; i < 20; i++) {
    const s = randomSillyName(random);
    if (!used.has(s)) return s;
  }
  return SILLY_NAMES.find((s) => !used.has(s)) ?? randomSillyName(random);
}

/** The name the person chose (or kept) in this browser, for every profile: empty for a browser that had a name before it was asked. */
export const NAME_CHOSEN = "vine-name-chosen";

/**
 * Whether to ask for a name on this visit. A browser that used vine before this
 * question existed already has a name it knows and a pencil to change it: it is
 * not asked, and is remembered as having chosen.
 */
export function needsName(storage: Pick<Storage, "getItem" | "setItem">, usedBefore: boolean): boolean {
  if (storage.getItem(NAME_CHOSEN) !== null) return false;
  if (usedBefore) {
    storage.setItem(NAME_CHOSEN, "");
    return false;
  }
  return true;
}

/** The initials an avatar shows for a name by itself: of its first and last words, or its first two letters. */
const plainInitials = (name: string): string => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0]![0]! + words[words.length - 1]![0]! : (words[0] ?? "").slice(0, 2)).toUpperCase();
};

/**
 * Initials that tell apart people whose names would show the same ones (Craigslist, Craigosaurus Rex
 * and Craiginator are all CR): the first letter, then the first letter after what those names share
 * at their start (CS, CO, CI). Only names that clash are in the answer; a name with nothing after the
 * shared start keeps its own.
 */
export function distinctInitials(names: readonly string[]): Map<string, string> {
  const groups = new Map<string, string[]>();
  for (const n of new Set(names)) groups.set(plainInitials(n), [...(groups.get(plainInitials(n)) ?? []), n]);
  const out = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const lower = group.map((n) => n.trim().toLowerCase());
    let shared = 0;
    while (lower.every((n) => shared < n.length && n[shared] === lower[0]![shared])) shared++;
    for (const n of group) {
      const next = n.trim().slice(shared).replace(/\s+/g, "")[0];
      if (next && shared > 0) out.set(n, (n.trim()[0]! + next).toUpperCase());
    }
  }
  return out;
}
