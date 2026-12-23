// `vine setup` (advertised as `npx vine-context setup`): everything a new
// machine needs, in one go, and safe to run again: each step looks at what's
// already there first, and only does what's missing or broken.
//
//   1. the global `vine` command (the plugin runs it)
//   2. the plugin, for each agent found (Claude Code, Codex), and the lines
//      to paste into any other MCP agent
//   3. your display name
//   4. the `vine doctor` checks
//   5. the network: does it look like it needs TURN?
//   6. TURN: Cloudflare's with a key on their account, your own, or none (the default)
//   7. autostart at login (macOS)
//
// Then a summary of the steps, the lines for other agents if none was set up,
// and, last, what to do next. Ctrl-C at any question stops there.
//
// What it prints: a heading for each step ("Step 2 of 7: Your agents"), and
// under it one line per result, each starting with a mark (✓ fine or done,
// → would be done, – skipped, ! worth a look, ✗ failed). Explanations are
// printed only where there is something to decide or fix. Every command it
// runs is printed first. --dry-run runs only the read-only
// checks, and prints what it would do instead of doing it.

import { spawnSync } from "node:child_process";
import { bundleHome, installer } from "../core/install-kind.js";
import { packageInfo } from "../core/package-root.js";
import { Cancelled, type Prompter } from "./prompt.js";

type Agent = "claude" | "codex";
type TurnChoice = "cloudflare" | "custom" | "none";

export interface SetupOptions {
  yes?: boolean;
  /** Which agents to install the plugin for; none: no agent. Default: those found. */
  agents?: Agent[] | "none";
  turn?: TurnChoice;
  json?: boolean;
  dryRun?: boolean;
}

type StepStatus = "ok" | "done" | "would" | "skipped" | "warn" | "failed";

interface StepResult {
  step: string;
  status: StepStatus;
  detail: string;
  /** Commands run (or, with dry-run, that would be). Never holds a secret. */
  commands?: string[];
}

interface RunResult {
  status: number | null;
  stdout: string;
}

/** What the wizard touches outside itself, so tests can stand in for it. */
export interface SetupDeps {
  prompt: Prompter;
  /** Human-readable output (stderr with --json). */
  say(line: string): void;
  /** Colour the marks and headings (a terminal that takes ANSI colours). */
  colour?: boolean;
  /** Words for the marks, not symbols (a terminal that may not draw them). */
  plain?: boolean;
  /** How wide to wrap text. */
  width?: number;
  /** Path of a command on PATH, or undefined. */
  which(cmd: string): string | undefined;
  /** Runs a command quietly and returns its output (read-only queries). */
  query(cmd: string, args: string[]): RunResult;
  /** Runs a command that changes something, its output shown to the person. */
  run(cmd: string, args: string[]): RunResult;
  platform: NodeJS.Platform;
  dataDir: string;
  /** Run through npx (so `vine` may not be installed yet). */
  viaNpx: boolean;
  /** The standalone bundle's folder, when this vine runs from one (scripts/install.sh): npm didn't install it. */
  bundle?: string;
  version: string;
  doctor(): Promise<import("./doctor.js").DoctorResult>;
  network(): Promise<import("../p2p/netcheck.js").NetCheck>;
  name: { current(): { name: string; source: import("../core/identity.js").NameSource }; set(name: string): void };
  turn: {
    summary(): import("../p2p/ice.js").IceSummary;
    check(): Promise<{ ok: boolean; error?: string; relay?: string }>;
    cloudflare(o: { dryRun: boolean }): Promise<import("./cloudflare-setup.js").CloudflareSetupResult>;
    custom(): Promise<{ ok: boolean; error?: string; relay?: string; label?: string }>;
  };
  autostartOn(): boolean;
}

const quote = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, "'\\''")}'`);
const shown = (cmd: string, args: string[]) => [cmd, ...args].map(quote).join(" ");

/** a < b, for plain x.y.z versions. */
export function older(a: string, b: string): boolean {
  const pa = a.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const pb = b.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  return false;
}

const olderNote = (path: string, have: string) =>
  `An older vine comes first on your PATH (${path}, ${have || "unknown version"}): until it's removed, these settings start that one.`;

/**
 * The vine for other agents' settings when an older one comes first on the
 * PATH: this version's own, by its full path, if it answers with this
 * version; otherwise the one on the PATH, with a note that it's the old one.
 */
function newerVine(d: SetupDeps, fresh: string, path: string, have: string): [string, string | undefined] {
  if (fresh && d.query(fresh, ["--version"]).stdout.trim() === d.version) return [fresh, undefined];
  return [path, olderNote(path, have)];
}

/** Where the guide lists the lines to paste for each agent. */
const OTHER_AGENTS_URL = "https://github.com/vine-context/vine-context/blob/main/docs/GUIDE.md#other-mcp-agents";

/**
 * What to tell someone whose agent isn't Claude Code or Codex: the command an
 * MCP agent starts, and the entry most of them take in their MCP settings. It
 * uses vine's full path when known, because an app started from the Dock or
 * the Start menu often can't see the shell's PATH. With no vine on the PATH, a
 * bare `vine` would fail to start, so it goes through npx instead; `-y`
 * because npx's "Ok to proceed?" would hang an MCP server nobody can answer.
 */
function otherAgentLines(vine: string | undefined, note?: string): string[] {
  const [command, args] = vine ? [vine, ["mcp"]] : ["npx", ["-y", "vine-context", "mcp"]];
  const entry = ["{", '  "mcpServers": {', `    "vine-context": { "command": ${JSON.stringify(command)}, "args": ${JSON.stringify(args).replace(/,/g, ", ")} }`, "  }", "}"];
  return [
    "  Vine works with any agent that can start a local MCP server.",
    ...(vine ? [] : ["", "  vine isn't on your PATH, so these start it through npx. Once `vine` is on your PATH, `vine mcp` starts sooner."]),
    ...(note ? ["", `  ${note}`] : []),
    "",
    "  Add this to the agent's MCP settings:",
    "",
    ...entry.map((l) => `      ${l}`),
    "",
    "  Or, where it asks for a command to run:",
    "",
    `      ${shown(command, args)}`,
    "",
    "  Where each agent keeps its settings:",
    `      ${OTHER_AGENTS_URL}`,
  ];
}

/** Breaks text at spaces to fit `width`, every line starting with `indent`. */
function wrap(text: string, indent: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(" ")) {
      if (line && indent.length + line.length + 1 + word.length > width) {
        out.push(indent + line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    out.push(indent + line);
  }
  return out;
}

const STEPS = 7;
const MARKS: Record<StepStatus, { symbol: string; word: string; colour: string }> = {
  ok: { symbol: "✓", word: "ok   ", colour: "32" },
  done: { symbol: "✓", word: "done ", colour: "32" },
  would: { symbol: "→", word: "would", colour: "36" },
  skipped: { symbol: "–", word: "skip ", colour: "2" },
  warn: { symbol: "!", word: "warn ", colour: "33" },
  failed: { symbol: "✗", word: "FAIL ", colour: "31" },
};

const MARKETPLACE = "vine-context/vine-context";
const PLUGIN = "vine-context@vine-context";

const AGENTS: Record<Agent, { title: string; marketplaceList: string[]; marketplaceAdd: string[]; pluginList: string[]; install: string[]; installed(out: string): boolean; hasMarket(out: string): boolean }> = {
  claude: {
    title: "Claude Code",
    marketplaceList: ["plugin", "marketplace", "list"],
    marketplaceAdd: ["plugin", "marketplace", "add", MARKETPLACE],
    pluginList: ["plugin", "list"],
    install: ["plugin", "install", PLUGIN],
    installed: (out) => out.includes(PLUGIN),
    hasMarket: (out) => /(^|\s)vine-context(\s|$)/m.test(out),
  },
  codex: {
    title: "Codex",
    marketplaceList: ["plugin", "marketplace", "list"],
    marketplaceAdd: ["plugin", "marketplace", "add", MARKETPLACE],
    pluginList: ["plugin", "list"],
    install: ["plugin", "add", PLUGIN],
    installed: (out) => new RegExp(`^${PLUGIN.replace(/[.@]/g, "\\$&")}\\s+installed`, "m").test(out),
    hasMarket: (out) => /^vine-context\s/m.test(out),
  },
};

/** Exit code for Ctrl-C, as shells give it. */
const INTERRUPTED = 130;

export async function runSetup(o: SetupOptions, d: SetupDeps): Promise<{ steps: StepResult[]; exitCode: number }> {
  const steps: StepResult[] = [];
  try {
    return { steps, exitCode: await walkThrough(o, d, steps) };
  } catch (e) {
    if (!(e instanceof Cancelled)) throw e;
    // Ctrl-C at any question stops here: say what is already in place, and how to carry on.
    const made = steps.filter((s) => s.status === "done").map((s) => `  - ${s.detail}`);
    d.say(`\n\nStopped. ${made.length ? "These were already done, and stay:" : "Nothing was changed."}`);
    for (const l of made) d.say(l);
    d.say(`To carry on, run \`${again(d)}\`.`);
    return { steps, exitCode: INTERRUPTED };
  }
}

/** The command that runs setup again. */
const again = (d: SetupDeps) => (d.bundle ? "vine setup" : "npx vine-context setup");

/** Goes through the steps, adding each result to `steps`. Returns the exit code. */
async function walkThrough(o: SetupOptions, d: SetupDeps, steps: StepResult[]): Promise<number> {
  const dry = Boolean(o.dryRun);
  const width = d.width ?? 88;
  const paint = (code: string, text: string) => (d.colour ? `\x1b[${code}m${text}\x1b[0m` : text);
  const mark = (status: StepStatus) => paint(MARKS[status].colour, d.plain ? MARKS[status].word : MARKS[status].symbol);
  /** A line of explanation under a step's heading, wrapped. */
  const note = (text: string) => {
    for (const l of wrap(text, "    ", width)) d.say(l);
  };
  /** One result: its mark, then what happened, wrapped under itself. */
  const result = (status: StepStatus, text: string) => {
    const pad = " ".repeat((d.plain ? MARKS[status].word.length : 1) + 3);
    // A sentence starts with a capital, except the command's own name.
    const [head = "", ...rest] = wrap(/^vine\b/.test(text) ? text : text.charAt(0).toUpperCase() + text.slice(1), pad, width);
    d.say(`  ${mark(status)} ${head.slice(pad.length)}`);
    for (const l of rest) d.say(l);
  };
  const record = (r: StepResult) => {
    steps.push(r);
    result(r.status, r.detail);
  };
  const heading = (n: number, title: string) => d.say(`\n${paint("1", `Step ${n} of ${STEPS}: ${title}`)}`);
  /** Prints the command, then runs it (or, dry, doesn't). True if it ran and succeeded. */
  const act = (cmd: string, args: string[], commands: string[]): boolean => {
    const line = shown(cmd, args);
    commands.push(line);
    d.say(`    $ ${line}`);
    if (dry) return true;
    return d.run(cmd, args).status === 0;
  };

  d.say(paint("1", `Vine Context setup ${d.version}`));
  d.say(dry ? "Dry run: this only looks, and changes nothing." : "Seven steps. Each one checks what is already there and only fixes what is missing.");

  // 1. The global vine command.
  heading(1, "The vine command");
  // Which vine the lines for other agents name: the one on the PATH, unless an older vine comes first there.
  let agentVine = d.which("vine");
  let agentNote: string | undefined;
  {
    const path = d.which("vine");
    const have = path ? d.query(path, ["--version"]).stdout.trim() : "";
    const commands: string[] = [];
    if (path && have && !older(have, d.version)) record({ step: "vine", status: "ok", detail: `vine ${have} is installed (${path})` });
    else if (d.bundle) {
      // The installer's vine: npm can't repair it, and may not be on this machine at all.
      const win = d.platform === "win32";
      const link = win ? `${d.bundle}\\bin` : `${d.bundle}/bin/vine`;
      if (path) [agentVine, agentNote] = newerVine(d, win ? `${d.bundle}\\bin\\vine.cmd` : link, path, have);
      record({
        step: "vine",
        status: "warn",
        detail: path
          ? `another vine comes first on your PATH (${path}, ${have || "unknown version"}), and it is older than this one (${d.version}). Remove it (\`npm uninstall -g vine-context\`, if npm installed it), or the plugin will keep running it`
          : win
            ? `vine isn't on your PATH, and the plugin needs it there. Run the installer again in PowerShell, which adds it to your user PATH (\`${installer(d.platform)}\`), or add ${link} to your PATH yourself, then open a new terminal`
            : `vine isn't on your PATH, and the plugin needs it there. Run the installer again, which links it and says what to add to your PATH (\`${installer(d.platform)}\`), or link ${link} from a folder on your PATH`,
      });
    } else {
      const why = path
        ? `vine ${have || "(unknown version)"} is older than ${d.version}`
        : `vine isn't installed globally${d.viaNpx ? " (this is a temporary npx copy)" : ""}, and the plugin needs it on your PATH`;
      note(`${why.charAt(0).toUpperCase()}${why.slice(1)}.`);
      if (await d.prompt.confirm(`    Install vine-context ${d.version} globally with npm?`, true)) {
        const ok = act("npm", ["install", "-g", `vine-context@${d.version}`], commands);
        if (dry || !ok) record({ step: "vine", status: dry ? "would" : "failed", detail: dry ? `would install vine-context ${d.version}` : "npm install failed (see above)", commands });
        else {
          // npm can succeed and still leave vine out of reach: its global folder isn't on every PATH (nvm, a custom prefix).
          const now = d.which("vine");
          const nowHave = now ? d.query(now, ["--version"]).stdout.trim() : "";
          if (!now) {
            const folder = d.platform === "win32" ? "that folder" : "the bin folder inside it";
            record({ step: "vine", status: "warn", detail: `installed vine-context ${d.version}, but vine still isn't on your PATH: npm's global folder isn't on it. \`npm prefix -g\` shows the folder: add ${folder} to your PATH, then open a new terminal`, commands });
          } else if (nowHave && older(nowHave, d.version)) {
            const prefix = d.query("npm", ["prefix", "-g"]).stdout.trim();
            const fresh = prefix ? (d.platform === "win32" ? `${prefix}\\vine.cmd` : `${prefix}/bin/vine`) : "";
            [agentVine, agentNote] = newerVine(d, fresh, now, nowHave);
            record({ step: "vine", status: "warn", detail: `installed vine-context ${d.version}, but an older vine comes first on your PATH (${now}, ${nowHave}). Remove it, or put npm's global folder (\`npm prefix -g\`) ahead of it`, commands });
          } else {
            agentVine = now;
            record({ step: "vine", status: "done", detail: `installed vine-context ${d.version}`, commands });
          }
        }
      } else {
        if (path) agentNote = olderNote(path, have);
        record({ step: "vine", status: "skipped", detail: `not installed: run \`npm install -g vine-context\` before using the plugin` });
      }
    }
  }

  // 2. The plugin for each agent.
  heading(2, "Your agents");
  {
    const wanted: Agent[] = o.agents === "none" ? [] : (o.agents ?? (["claude", "codex"] as Agent[]).filter((a) => d.which(a)));
    if (o.agents === "none") record({ step: "agents", status: "skipped", detail: "no agent (--agent none)" });
    else if (!wanted.length) record({ step: "agents", status: "skipped", detail: "no Claude Code or Codex found on your PATH: add vine to your own agent with the lines at the end" });
    for (const a of wanted) {
      const spec = AGENTS[a];
      if (!d.which(a)) {
        record({ step: `plugin:${a}`, status: "skipped", detail: `${spec.title} (\`${a}\`) isn't on your PATH` });
        continue;
      }
      if (spec.installed(d.query(a, spec.pluginList).stdout)) {
        record({ step: `plugin:${a}`, status: "ok", detail: `${spec.title}: the vine-context plugin is installed` });
        continue;
      }
      const commands: string[] = [];
      const needMarket = !spec.hasMarket(d.query(a, spec.marketplaceList).stdout);
      note(`${spec.title} doesn't have the plugin yet.`);
      if (!(await d.prompt.confirm(`    Install the plugin for ${spec.title}?`, true))) {
        record({ step: `plugin:${a}`, status: "skipped", detail: `${spec.title}: not installed (\`${shown(a, spec.install)}\` installs it)` });
        continue;
      }
      const ok = (!needMarket || act(a, spec.marketplaceAdd, commands)) && act(a, spec.install, commands);
      record({
        step: `plugin:${a}`,
        status: dry ? "would" : ok ? "done" : "failed",
        detail: dry ? `${spec.title}: would install the plugin` : ok ? `${spec.title}: plugin installed (restart ${spec.title} to load it)` : `${spec.title}: install failed (see above)`,
        commands,
      });
    }
  }

  // 3. Display name.
  heading(3, "Your name");
  {
    const cur = d.name.current();
    if (cur.source === "VINE_USER") record({ step: "name", status: "ok", detail: `${cur.name} (from VINE_USER)` });
    else {
      const from = { chosen: "set before", git: "from git", os: "from your computer account", login: "your login name", generated: "made up" }[cur.source] ?? cur.source;
      // A found name is offered to keep or change; a guess is only the fallback, so ask for theirs.
      const guessed = cur.source === "login" || cur.source === "generated";
      const question = guessed ? `    Your name, as others will see it (Enter keeps ${cur.name}, ${from})` : `    The name others see you as (${from})`;
      const name = (await d.prompt.ask(question, cur.name)).trim().slice(0, 60);
      if (cur.source === "chosen" && name === cur.name) record({ step: "name", status: "ok", detail: `${name}` });
      else if (!name) record({ step: "name", status: "skipped", detail: `kept ${cur.name}` });
      // A kept guess isn't saved, so a better name found later (or given here next time) replaces it.
      else if (guessed && name === cur.name) record({ step: "name", status: "skipped", detail: `using ${cur.name} for now (${from}); set your own with \`vine setup\`` });
      else {
        if (!dry) d.name.set(name);
        record({ step: "name", status: dry ? "would" : "done", detail: dry ? `would save ${name} as your name` : `saved ${name} as your name` });
      }
    }
  }

  // 4. Doctor.
  heading(4, "This machine");
  {
    const r = await d.doctor();
    // Only the checks that have something to say: the ones that passed are counted below.
    for (const c of r.checks) if (c.level !== "ok") result(c.level === "fail" ? "failed" : "warn", `${c.name}: ${c.detail}`);
    const bad = r.checks.filter((c) => c.level === "fail");
    const warned = r.checks.filter((c) => c.level === "warn").length;
    record(
      bad.length
        ? { step: "doctor", status: "failed", detail: `${bad.length} check(s) failed: ${bad.map((c) => c.name).join(", ")} (\`vine doctor\` shows them)` }
        : { step: "doctor", status: "ok", detail: warned ? `the other ${r.checks.length - warned} checks passed` : `all ${r.checks.length} checks passed` },
    );
  }

  // 5. Network.
  heading(5, "Your network");
  let needsTurn = false;
  {
    const n = await d.network();
    needsTurn = n.needsTurn;
    note(n.summary);
    record({
      step: "network",
      status: n.relaysUp === 0 ? "failed" : n.needsTurn ? "warn" : "ok",
      detail: n.relaysUp === 0 ? "no Nostr relay reachable" : n.needsTurn ? "this network will likely need TURN" : "direct connections should work from here",
    });
  }

  // 6. TURN.
  heading(6, "A TURN server (only for networks that block direct connections)");
  {
    const explain = () =>
      note(
        "Vine connects members directly when it can. A TURN server relays the encrypted connection when it can't, and only one machine in a pair needs one. " +
          "Changes are forwarded between members, so you need it only if you can reach no member at all.",
      );
    const s = d.turn.summary();
    let choice: TurnChoice | undefined = o.turn;
    let working = false;
    if (s.source === "env") {
      record({ step: "turn", status: "ok", detail: `VINE_ICE is set and replaces the TURN setting (${s.turn ?? "no TURN server"})` });
      choice = "none";
      working = true;
    } else if (s.turn && !choice) {
      const c = await d.turn.check();
      if (c.ok) {
        record({ step: "turn", status: "ok", detail: `${s.turn} is set and lent a relay address` });
        working = true;
      } else {
        note(`${s.turn} is set, but it doesn't work: ${c.error}`);
        choice = s.provider === "cloudflare" ? "cloudflare" : undefined; // repair it
      }
    }
    if (!working) {
      if (!choice) {
        if (needsTurn) explain();
        note(needsTurn ? "This network looks like it needs TURN. You can skip it now and add it when someone can't connect: `vine turn set --provider cloudflare`." : "This network looks fine without TURN. You can add it later with `vine turn set --provider cloudflare`.");
        const i = await d.prompt.choose(
          "    Set up TURN?",
          ["Set up Cloudflare TURN (free for this use; your own Cloudflare account)", "Use my own TURN server", "Skip"],
          2, // even when it's needed: TURN takes a Cloudflare account and a key, which Enter shouldn't walk anyone into
        );
        choice = (["cloudflare", "custom", "none"] as const)[i];
      }
      if (choice === "none") record({ step: "turn", status: needsTurn ? "warn" : "skipped", detail: needsTurn ? "no TURN server: some members may not be able to connect (`vine turn set --provider cloudflare` adds one)" : "no TURN server (not needed here)" });
      else if (choice === "cloudflare") {
        if (!dry && !d.prompt.interactive)
          record({ step: "turn", status: "failed", detail: "Cloudflare TURN needs a terminal to type the key in unseen: run `vine turn set --provider cloudflare` in one" });
        else {
          const r = await d.turn.cloudflare({ dryRun: dry });
          record(
            dry
              ? { step: "turn", status: "would", detail: "would set up Cloudflare TURN" }
              : r.ok
                ? { step: "turn", status: "done", detail: `Cloudflare TURN set up${r.created ? " (a new TURN key)" : ""}, and it lent a relay address (${r.relay})` }
                : { step: "turn", status: "failed", detail: `Cloudflare TURN: ${r.error}` },
          );
        }
      } else if (choice === "custom") {
        if (dry) record({ step: "turn", status: "would", detail: "would ask for your TURN server, username and (unseen) password, save them, and test it" });
        else {
          const r = await d.turn.custom();
          record(r.ok ? { step: "turn", status: "done", detail: `${r.label} set, and it lent a relay address (${r.relay})` } : { step: "turn", status: "failed", detail: `TURN server: ${r.error}` });
        }
      }
    }
  }

  // 7. Autostart.
  heading(7, "Syncing after a restart");
  {
    if (d.platform !== "darwin") record({ step: "autostart", status: "skipped", detail: "autostart is for macOS; elsewhere run `vine up` from your login scripts" });
    else if (d.autostartOn()) record({ step: "autostart", status: "ok", detail: "`vine up` already runs at login" });
    else if (await d.prompt.confirm("    Run `vine up` at login, so your shared contexts sync after a restart?", true)) {
      const commands: string[] = [];
      // The global vine, not this (possibly npx) copy: the launch agent must outlive it.
      const vine = d.which("vine");
      const ok = vine || dry ? act(vine ?? "vine", ["autostart", "on"], commands) : false;
      record({ step: "autostart", status: dry ? "would" : ok ? "done" : "failed", detail: dry ? "would turn autostart on" : ok ? "autostart on" : "couldn't turn autostart on (is vine installed?)", commands });
    } else record({ step: "autostart", status: "skipped", detail: "autostart off (`vine autostart on` turns it on)" });
  }

  // The summary: how the steps went, then what to do next.
  const count = (...which: StepStatus[]) => steps.filter((s) => which.includes(s.status)).length;
  const failed = count("failed");
  const parts = [
    [count("ok"), "already fine"],
    [count("done"), "set up now"],
    [count("would"), "would be set up"],
    [count("skipped"), "skipped"],
    [count("warn"), "worth a look"],
    [failed, "failed"],
  ] as const;
  d.say(`\n${paint("1", "Summary")}`);
  d.say(`  ${parts.filter(([n]) => n).map(([n, label]) => `${n} ${label}`).join(" · ")}`);
  for (const s of steps) if (s.status === "failed" || s.status === "warn") result(s.status, s.detail);
  d.say(failed ? `  ${failed} step(s) need attention. Fix what they say, then run \`${again(d)}\` again.` : dry ? "  Dry run done: nothing was changed." : "  All set.");

  const installed = steps.some((s) => s.step.startsWith("plugin:") && (s.status === "done" || s.status === "would"));
  const hasAgent = steps.some((s) => s.step.startsWith("plugin:") && s.status !== "skipped");
  // The next step comes last, where the eye lands. These lines are only for someone whose agent setup can't set up itself.
  if (!hasAgent) {
    d.say(`\n${paint("1", "Using another agent (Cursor, VS Code, Gemini CLI, Claude Desktop, Windsurf…)")}`);
    for (const line of otherAgentLines(agentVine, agentNote)) d.say(line);
  }

  d.say(`\n${paint("1", "What to do next")}`);
  const next = [
    ...(installed ? ["Restart your agent, so it loads the plugin."] : []),
    ...(hasAgent ? [] : ["Add vine to your agent (see “Using another agent” above), then restart it."]),
    'Tell your agent: "start a context called team-dinner". It saves all claims and questions from the chat unless you give it a topic.',
    'To bring someone in: "invite Sam". Send them the line it gives you.',
  ];
  next.forEach((line, i) => {
    const [head = "", ...rest] = wrap(line, "     ", width);
    d.say(`  ${i + 1}. ${head.trimStart()}`);
    for (const l of rest) d.say(l);
  });
  d.say("  To see an example first, with no agent: vine demo");
  if (hasAgent) d.say("  Using another agent too? vine setup --agent none shows its settings.");
  return failed ? 1 : 0;
}

async function realDeps(o: SetupOptions, prompt: Prompter): Promise<SetupDeps> {
  const [{ defaultDataDir }, identity, ice, { existsSync }, { homedir }, { join, delimiter }] = await Promise.all([
    import("../core/graph.js"),
    import("../core/identity.js"),
    import("../p2p/ice.js"),
    import("node:fs"),
    import("node:os"),
    import("node:path"),
  ]);
  const dataDir = defaultDataDir();
  const out = o.json ? process.stderr : process.stdout;
  const say = (l: string) => out.write(`${l}\n`);
  const which = (cmd: string) => {
    for (const dir of (process.env.PATH ?? "").split(delimiter)) {
      // npx (npm exec) puts its throwaway install, and the project's, first on PATH: those aren't installed.
      if (/[\\/]_npx[\\/]|node_modules[\\/]\.bin/.test(dir)) continue;
      for (const ext of process.platform === "win32" ? [".cmd", ".exe", ""] : [""]) {
        const p = join(dir, cmd + ext);
        if (dir && existsSync(p)) return p;
      }
    }
    return undefined;
  };
  return {
    prompt,
    say,
    colour: Boolean(out.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb",
    // The old Windows console may not draw the marks; Windows Terminal does.
    plain: process.platform === "win32" && !process.env.WT_SESSION,
    width: Math.max(60, Math.min(out.columns ?? 88, 100)),
    which,
    query: (cmd, args) => {
      const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" });
      return { status: r.status, stdout: r.stdout ?? "" };
    },
    run: (cmd, args) => {
      // Output goes to the person (stderr with --json, so stdout stays JSON).
      const r = spawnSync(cmd, args, { stdio: ["inherit", o.json ? 2 : "inherit", "inherit"], shell: process.platform === "win32" });
      return { status: r.status, stdout: "" };
    },
    platform: process.platform,
    dataDir,
    viaNpx: process.env.npm_command === "exec" || /[\\/]_npx[\\/]/.test(process.argv[1] ?? ""),
    bundle: bundleHome(),
    version: packageInfo().version,
    doctor: async () => {
      const { runDoctor } = await import("./doctor.js");
      // Setup prints the checks that need a word itself; `vine doctor` lists them all.
      return runDoctor({ network: false, print: () => undefined });
    },
    network: async () => {
      const { checkNetwork } = await import("../p2p/netcheck.js");
      return checkNetwork();
    },
    name: {
      current: () => identity.resolveName(dataDir),
      set: (n) => void identity.setName(dataDir, n),
    },
    turn: {
      summary: () => ice.resolveIce(dataDir).summary,
      check: () => ice.checkStoredTurn(dataDir),
      cloudflare: async ({ dryRun }) => {
        const { setupCloudflare } = await import("./cloudflare-setup.js");
        return setupCloudflare({ dataDir, prompt, say: (l) => say(`    ${l}`), dryRun });
      },
      custom: async () => {
        const { keychainTool } = await import("../core/secret.js");
        try {
          const where = await prompt.ask("    TURN server (host or host:port)");
          const { host, port } = ice.parseHostPort(where);
          const username = await prompt.ask("    Username");
          const transport = (["udp", "tcp", "tls"] as const)[await prompt.choose("    How is it reached?", ["UDP (usual)", "TCP", "TLS"], 0)];
          const store = keychainTool() ? "keychain" : "file";
          const password = await prompt.hidden(`    Password for ${username} on ${host} (typed unseen)`);
          const t = ice.saveTurn(dataDir, { host, port, username, transport, store, password });
          const c = await ice.checkStoredTurn(dataDir);
          return { ...c, label: `${t.host}:${t.port} (${t.transport})` };
        } catch (e) {
          if (e instanceof Cancelled) throw e;
          return { ok: false, error: (e as Error).message };
        }
      },
    },
    autostartOn: () => existsSync(join(homedir(), "Library", "LaunchAgents", "dev.vine.up.plist")),
  };
}

const SETUP_USAGE = `Usage: vine setup [--yes] [--agent claude|codex|none] [--turn cloudflare|custom|none] [--json] [--dry-run]
  (or, before vine is installed: npx vine-context setup, or the installer in the README)

Sets this machine up for Vine Context, and repairs it when run again:
installs the vine command and your agents' plugin, confirms your name, checks
the machine and the network, sets up TURN if the network needs it, and offers
autostart at login (macOS).

  --yes        take the default answer to every question (secrets are still typed, unseen)
  --agent      which agents get the plugin (comma-separated); default: those found
  --turn       cloudflare, custom or none, instead of asking
  --json       print the steps' results as JSON on stdout (the rest goes to stderr)
  --dry-run    run the read-only checks only, and print what would be done`;

export async function setupCommand(args: string[]): Promise<number> {
  const { parseArgs } = await import("node:util");
  let values: Record<string, string | boolean | undefined>;
  try {
    ({ values } = parseArgs({
      args,
      options: { yes: { type: "boolean", short: "y" }, agent: { type: "string" }, turn: { type: "string" }, json: { type: "boolean" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } },
    }));
  } catch (e) {
    console.error(`${(e as Error).message}\n\n${SETUP_USAGE}`);
    return 2;
  }
  if (values.help) {
    console.log(SETUP_USAGE);
    return 0;
  }
  const agentArg = values.agent as string | undefined;
  const agents = agentArg === undefined ? undefined : agentArg === "none" ? ("none" as const) : (agentArg.split(",").map((s) => s.trim()) as Agent[]);
  const turn = values.turn as TurnChoice | undefined;
  if ((Array.isArray(agents) && agents.some((a) => !(a in AGENTS))) || (turn && !["cloudflare", "custom", "none"].includes(turn))) {
    console.error(SETUP_USAGE);
    return 2;
  }
  const o: SetupOptions = { yes: Boolean(values.yes), agents, turn, json: Boolean(values.json), dryRun: Boolean(values["dry-run"]) };
  const { terminalPrompter, defaultsPrompter } = await import("./prompt.js");
  const prompt = o.yes ? defaultsPrompter(terminalPrompter()) : terminalPrompter();
  const deps = await realDeps(o, prompt);
  try {
    const r = await runSetup(o, deps);
    if (o.json) console.log(JSON.stringify({ version: deps.version, dryRun: Boolean(o.dryRun), steps: r.steps }, null, 2));
    return r.exitCode;
  } catch (e) {
    console.error((e as Error).message);
    return 1;
  }
}
