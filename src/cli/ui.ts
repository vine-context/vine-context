// What `vine setup` looks like. There are two ways to draw it, chosen once:
//
// - Live: a terminal that can redraw a line and draw symbols. Questions are
//   answered in place, and anything that takes time has a spinner that counts the seconds.
// - Plain: everything else (a pipe, CI, TERM=dumb, no symbols, or
//   ACCESSIBLE=1 for a screen reader). Lines are only ever added, and each
//   starts with a word.
//
// NO_COLOR keeps the live one, without colour. Colour is only ever on marks and
// headings, never the only way something is said.

import { styleText } from "./style.js";
import { Cancelled, terminalPrompter, type Prompter } from "./prompt.js";

export type Mark = "ok" | "would" | "skipped" | "warn" | "failed" | "info";

export interface Ui {
  prompt: Prompter;
  intro(title: string, version: string): void;
  /** One result: a mark and a sentence. Later lines of `text` are its explanation. */
  line(mark: Mark, text: string): void;
  /** Words under the line above, such as what to do about it. */
  detail(text: string): void;
  /**
   * Shows that something is happening until `fn` settles. Ctrl-C aborts
   * `fn`'s signal and rejects with Cancelled. `commands` are what is being run.
   */
  working<T>(doing: string, fn: (signal: AbortSignal) => Promise<T>, commands?: string[]): Promise<T>;
  outro(text: string): void;
  /** The last words, under the outro. A line that starts with two spaces is something to type: kept whole, and stood out. */
  next(lines: string[]): void;
  stopped(text: string): void;
}

/** Breaks text at spaces to fit `width`. A longer word, and a line that starts with two spaces (something to type), are left whole, so they can still be copied. */
export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    if (para.startsWith("  ")) {
      out.push(para);
      continue;
    }
    let line = "";
    for (const word of para.split(" ")) {
      if (line && line.length + 1 + word.length > width) {
        out.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    out.push(line);
  }
  return out;
}

/** Whether this terminal draws ✓ and ◆: not the Linux console, the old Windows one, or one whose locale isn't UTF-8. */
export function drawsSymbols(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === "win32") return Boolean(env.WT_SESSION || env.ConEmuTask || env.TERM_PROGRAM || env.TERM?.startsWith("xterm"));
  if (env.TERM === "linux") return false;
  const locale = env.LC_ALL || env.LC_CTYPE || env.LANG;
  return !locale || /utf-?8/i.test(locale);
}

const set = (v: string | undefined) => Boolean(v) && v !== "0" && v !== "false";

/** Whether to draw live, for these streams. */
export function isLive(o: { out: { isTTY?: boolean }; input: { isTTY?: boolean }; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform }): boolean {
  const env = o.env ?? process.env;
  return Boolean(o.out.isTTY && o.input.isTTY) && env.TERM !== "dumb" && !set(env.CI) && !set(env.ACCESSIBLE) && drawsSymbols(env, o.platform);
}

/** Runs `fn` with a signal that Ctrl-C aborts. In raw mode Ctrl-C arrives as a key, and keys typed meanwhile are dropped. */
async function cancellable<T>(fn: (signal: AbortSignal) => Promise<T>, raw: boolean): Promise<T> {
  const stop = new AbortController();
  const { stdin } = process;
  let cancel = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => {
      stop.abort();
      reject(new Cancelled());
    };
  });
  const onKey = (b: Buffer) => {
    if (b.includes(3)) cancel();
  };
  process.once("SIGINT", cancel);
  if (raw) {
    stdin.setRawMode(true);
    stdin.on("data", onKey);
    stdin.resume();
  }
  try {
    return await Promise.race([fn(stop.signal), cancelled]);
  } finally {
    process.off("SIGINT", cancel);
    if (raw) {
      stdin.off("data", onKey);
      stdin.setRawMode(false);
      stdin.pause();
    }
  }
}

const WORDS: Record<Mark, string> = { ok: "ok", would: "plan", skipped: "skip", warn: "note", failed: "FAIL", info: "info" };

export function plainUi(write: (line: string) => void, o: { width?: number; prompt?: Prompter } = {}): Ui {
  const width = o.width ?? 88;
  const words = (word: string, text: string) => wrap(text, width - 6).forEach((l, i) => write(`${(i ? "" : word).padEnd(5)} ${l}`.trimEnd()));
  return {
    prompt: o.prompt ?? terminalPrompter(),
    intro: (title, version) => write(`${title} ${version}\n`),
    line: (mark, text) => words(WORDS[mark], text),
    detail: (text) => words("", text),
    working: (doing, fn, commands = []) => {
      words("...", doing);
      for (const c of commands) write(`      $ ${c}`);
      return cancellable(fn, false);
    },
    outro: (text) => write(`\n${text}`),
    next: (lines) => {
      write("");
      for (const l of lines) for (const w of wrap(l, width)) write(w);
    },
    stopped: (text) => write(`\n${wrap(text, width).join("\n")}`),
  };
}

const FRAMES = ["◒", "◐", "◓", "◑"];
/** The seconds appear once a wait is long enough to wonder about. */
const COUNT_AFTER_MS = 2000;

export async function liveUi(out: NodeJS.WriteStream = process.stdout): Promise<Ui> {
  const p = await import("@clack/prompts");
  const dim = (t: string) => styleText("dim", t);
  const bar = () => styleText("gray", "│");
  // Room for the guide at the left, and never against the edge. Asked each time: windows get resized.
  const width = () => Math.min(out.columns || 80, 88) - 4;
  const body = (text: string) => wrap(text, width()).join("\n");
  // A gap after a question or the title, none between results.
  let gap = 1;
  const spacing = () => {
    const s = gap;
    gap = 0;
    return { spacing: s };
  };
  const answer = async <T>(v: Promise<T | symbol>): Promise<T> => {
    const a = await v;
    gap = 1;
    if (p.isCancel(a)) throw new Cancelled();
    return a as T;
  };
  const prompt: Prompter = {
    interactive: true,
    ask: async (message, def) => (await answer<string>(p.text({ message: body(message), ...(def ? { placeholder: def, defaultValue: def } : {}) }))).trim() || def || "",
    hidden: async (message) => (await answer<string>(p.password({ message: body(message) }))).trim(),
    choose: (message, choices, def = 0) =>
      answer<number>(p.select({ message: body(message), initialValue: def, options: choices.map((c, value) => ({ value, ...(typeof c === "string" ? { label: c } : c) })) })),
    confirm: (message, def = true) => answer<boolean>(p.confirm({ message: body(message), initialValue: def })),
  };
  return {
    prompt,
    intro: (title, version) => p.intro(`${styleText(["bold", "green"], title)} ${dim(version)}`),
    line: (mark, text) => {
      const [first = "", ...rest] = wrap(text, width());
      const said = [first, ...rest].join("\n");
      if (mark === "ok") p.log.success(said, spacing());
      else if (mark === "warn") p.log.warn(said, spacing());
      else if (mark === "failed") p.log.error(said, spacing());
      else if (mark === "skipped") p.log.message(said, { ...spacing(), symbol: styleText("gray", "○") });
      else p.log.info(said, spacing());
    },
    detail: (text) => p.log.message(body(text), spacing()),
    async working(doing, fn) {
      const started = Date.now();
      const gapped = gap > 0;
      if (gapped) out.write(`${bar()}\n`);
      let frame = 0;
      const draw = () => {
        const ms = Date.now() - started;
        const elapsed = ms >= COUNT_AFTER_MS ? ` ${Math.floor(ms / 1000)}s` : "";
        const room = Math.max(8, (out.columns || 80) - 5 - elapsed.length);
        const text = `${doing}...`;
        out.write(`\r\x1b[2K${styleText("magenta", FRAMES[frame++ % FRAMES.length]!)}  ${text.length > room ? `${text.slice(0, room - 3)}...` : text}${dim(elapsed)}`);
      };
      // However this ends, the person gets their cursor back.
      const showCursor = () => void out.write("\x1b[?25h");
      process.once("exit", showCursor);
      out.write("\x1b[?25l");
      draw();
      const timer = setInterval(draw, 100);
      try {
        return await cancellable(fn, Boolean(process.stdin.isTTY));
      } finally {
        clearInterval(timer);
        // Leaves no trace, the gap above it included: what comes next draws its own.
        out.write(gapped ? "\r\x1b[2K\x1b[1A\x1b[2K" : "\r\x1b[2K");
        showCursor();
        process.off("exit", showCursor);
      }
    },
    outro: (text) => p.outro(styleText("bold", text)),
    next: (lines) => {
      for (const l of lines) for (const w of l.startsWith("  ") ? [styleText(["bold", "green"], l)] : wrap(l, width())) out.write(w ? `   ${w}\n` : "\n");
      out.write("\n");
    },
    stopped: (text) => {
      const [first = "", ...rest] = wrap(text, width());
      if (!gap) out.write(`${bar()}\n`);
      p.cancel(first);
      if (rest.length) out.write(`${rest.map((l) => (l ? `   ${l}` : "")).join("\n")}\n\n`);
    },
  };
}

/** The way to draw that suits this terminal. With `stderr`, plain and on stderr, so stdout stays clean for --json. */
export async function terminalUi(o: { stderr?: boolean } = {}): Promise<Ui> {
  if (!o.stderr && isLive({ out: process.stdout, input: process.stdin })) return liveUi();
  const out = o.stderr ? process.stderr : process.stdout;
  return plainUi((l) => void out.write(`${l}\n`), { width: Math.min(out.columns || 88, 88) });
}
