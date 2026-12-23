// `vine setup` (advertised as `npx vine-context setup`): everything a new
// machine needs, in one go, and safe to run again: it looks at what's already
// there first, and only does what's missing or broken.
//
//   1. look: the global `vine` command (the plugin runs it), the agents here
//      (Claude Code, Codex) and whether each has the plugin
//   2. ask, all at once: your display name, whether to go ahead (or see the
//      commands first), and autostart at login (macOS)
//   3. do it, with no more questions
//   4. check: the `vine doctor` checks, and whether the network allows direct
//      connections. TURN is set up only if asked for (--turn), or repaired if
//      it was set up and stopped working
//   5. end on the one thing to do next
//
// What it prints is one line per result (src/cli/ui.ts draws them). What npm
// and the agents print is kept back, and shown or saved only when they fail.
// --dry-run runs only the read-only checks, and prints what it would do, with
// the commands. Ctrl-C stops it anywhere, and it says what was already done.

import { spawn } from "node:child_process";
import { bundleHome, installer } from "../core/install-kind.js";
import { packageInfo } from "../core/package-root.js";
import { Cancelled, defaultsPrompter, type Prompter } from "./prompt.js";
import type { Mark, Ui } from "./ui.js";

type Agent = "claude" | "codex";
type TurnChoice = "cloudflare" | "custom" | "none";

export interface SetupOptions {
  yes?: boolean;
  /** Which agents to install the plugin for; other: no plugin, and the settings for any other agent. Default: those found. */
  agents?: Agent[] | "other";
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
  /** Everything it printed, stdout and stderr together, in order. */
  output?: string;
}

/** What the wizard touches outside itself, so tests can stand in for it. */
export interface SetupDeps {
  /** Draws everything, and asks. */
  ui: Ui;
  /** Path of a command on PATH, or undefined. */
  which(cmd: string): string | undefined;
  /** Runs a command quietly and returns its output (read-only queries). */
  query(cmd: string, args: string[]): Promise<RunResult>;
  /** Runs a command that changes something, and keeps what it prints. The signal stops it. */
  run(cmd: string, args: string[], signal: AbortSignal): Promise<RunResult>;
  /** Keeps a failed command's output, and returns the file's path (or nothing if it couldn't). */
  keepLog(text: string): string | undefined;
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
async function newerVine(d: SetupDeps, fresh: string, path: string, have: string): Promise<[string, string | undefined]> {
  if (fresh && (await d.query(fresh, ["--version"])).stdout.trim() === d.version) return [fresh, undefined];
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
    ...(vine ? [] : ["vine isn't on your PATH, so this starts it through npx. Once it is, `vine mcp` starts sooner.", ""]),
    ...(note ? [note, ""] : []),
    "Add this to your agent's MCP settings:",
    "",
    ...entry.map((l) => `  ${l}`),
    "",
    "Or, where it asks for a command to run:",
    "",
    `  ${shown(command, args)}`,
    "",
    "Where each agent keeps its settings:",
    `  ${OTHER_AGENTS_URL}`,
    "",
  ];
}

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
  const busy: { doing?: string } = {};
  try {
    return { steps, exitCode: await walkThrough(o, d, steps, busy) };
  } catch (e) {
    if (!(e instanceof Cancelled)) throw e;
    // Say what is already in place, and how to carry on.
    const made = steps.filter((s) => s.status === "done").map((s) => `- ${s.detail}`);
    const cut = busy.doing && `Stopped while ${busy.doing.charAt(0).toLowerCase()}${busy.doing.slice(1)}, which may be half done.`;
    const said = made.length ? [`${cut ?? "Stopped."} These were already done, and stay:`, ...made] : [cut ?? "Stopped. Nothing was changed."];
    d.ui.stopped([...said, `To carry on, run: ${again(d)}`].join("\n"));
    return { steps, exitCode: INTERRUPTED };
  }
}

/** The command that runs setup again. */
const again = (d: SetupDeps) => (d.bundle || (!d.viaNpx && d.which("vine")) ? "vine setup" : "npx vine-context setup");

/** "a", "a and b". */
const both = (words: string[]) => words.join(" and ");

/** Why npm couldn't install vine, and the way out, in place of npm's own page of errors. */
function npmTrouble(output: string, d: SetupDeps): { what: string; fix: string } {
  if (/\b(EACCES|EPERM)\b/.test(output))
    return { what: "npm isn't allowed to write to its global folder", fix: `This is common when Node came from its own installer. Vine's installer brings its own Node and avoids it:\n\n  ${installer(d.platform)}` };
  if (/\b(ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENETUNREACH)\b/.test(output)) return { what: "npm couldn't reach its registry", fix: `Check your connection, or npm's proxy setting, then run: ${again(d)}` };
  if (/\b(ETARGET|E404)\b/.test(output)) return { what: `npm doesn't have vine-context ${d.version} yet`, fix: "It may still be publishing. Try again in a few minutes." };
  const last = output.split("\n").map((l) => l.replace(/^npm (error|ERR!)\s*/, "").trim()).filter((l) => l && !/complete log of this run|_logs/.test(l)).at(-1);
  return { what: "npm couldn't install the vine command", fix: `${last ? `${last}\n` : ""}Try it yourself to see more: npm install -g vine-context` };
}

/** Something to do, once the person agrees: `does` finishes the sentence "this adds …". */
interface Job {
  step: string;
  doing: string;
  does: string;
  commands: [string, string[]][];
}

/** Looks, asks, does and checks, adding each result to `steps`. Returns the exit code. */
async function walkThrough(o: SetupOptions, d: SetupDeps, steps: StepResult[], busy: { doing?: string }): Promise<number> {
  const { ui } = d;
  const dry = Boolean(o.dryRun);
  const MARK: Record<StepStatus, Mark> = { ok: "ok", done: "ok", would: "would", skipped: "skipped", warn: "warn", failed: "failed" };
  /** Adds a result and shows it, in other words if `say` gives them (or not at all, if it's empty). */
  const record = (r: StepResult, say = r.detail) => {
    steps.push(r);
    // A sentence starts with a capital, except a command's own name.
    if (say) ui.line(MARK[r.status], /^(vine|npm)\b/.test(say) ? say : say.charAt(0).toUpperCase() + say.slice(1));
  };
  /** Runs commands one after another until one fails. */
  const run = async (commands: Job["commands"], signal: AbortSignal) => {
    let output = "";
    for (const [cmd, args] of commands) {
      const r = await d.run(cmd, args, signal);
      output += `$ ${shown(cmd, args)}\n${r.output ?? r.stdout}\n`;
      if (r.status !== 0) return { ok: false, output };
    }
    return { ok: true, output };
  };
  const text = (commands: Job["commands"]) => commands.map(([c, a]) => shown(c, a));
  const work = async (job: Job) => {
    busy.doing = job.doing;
    const r = await ui.working(job.doing, (signal) => run(job.commands, signal), text(job.commands));
    busy.doing = undefined;
    return r;
  };
  const logged = (output: string) => {
    const file = d.keepLog(output);
    return file ? `\n\nFull output: ${file}` : "";
  };

  ui.intro("Vine Context", d.version);
  if (dry) ui.line("info", "Dry run: this only looks, and changes nothing.");

  // 1. Look.
  const wanted: Agent[] = o.agents === "other" ? [] : (o.agents ?? (["claude", "codex"] as Agent[]).filter((a) => d.which(a)));
  const seen = await ui.working("Looking at what's already here", async () => {
    const path = d.which("vine");
    const [have, ...agents] = await Promise.all([
      path ? d.query(path, ["--version"]).then((r) => r.stdout.trim()) : "",
      ...wanted.map(async (a) => {
        if (!d.which(a)) return { a, here: false, has: false, market: false };
        const [plugins, markets] = await Promise.all([d.query(a, AGENTS[a].pluginList), d.query(a, AGENTS[a].marketplaceList)]);
        return { a, here: true, has: AGENTS[a].installed(plugins.stdout), market: AGENTS[a].hasMarket(markets.stdout) };
      }),
    ]);
    return { path, have, agents };
  });

  const jobs: Job[] = [];
  /** Something only the person can finish, said again at the end. */
  let left: string | undefined;
  const { path, have } = seen;
  // Which vine the settings for other agents name: the one on the PATH, unless an older vine comes first there.
  let agentVine = path;
  let agentNote: string | undefined;
  if (path && have && !older(have, d.version)) record({ step: "vine", status: "ok", detail: `vine ${have} is installed (${path})` }, `vine ${have} is installed`);
  else if (d.bundle) {
    // The installer's vine: npm can't repair it, and may not be on this machine at all.
    const win = d.platform === "win32";
    const link = win ? `${d.bundle}\\bin` : `${d.bundle}/bin/vine`;
    if (path) [agentVine, agentNote] = await newerVine(d, win ? `${d.bundle}\\bin\\vine.cmd` : link, path, have);
    left = path
      ? `Another vine comes first on your PATH (${path}, ${have || "unknown version"}), and it is older than this one (${d.version}). Remove it (\`npm uninstall -g vine-context\`, if npm installed it), or the plugin will keep running it.`
      : win
        ? `vine isn't on your PATH, and the plugin needs it there. Run the installer again in PowerShell, which adds it to your user PATH (\`${installer(d.platform)}\`), or add ${link} to your PATH yourself, then open a new terminal.`
        : `vine isn't on your PATH, and the plugin needs it there. Run the installer again, which links it and says what to add to your PATH (\`${installer(d.platform)}\`), or link ${link} from a folder on your PATH.`;
    record({ step: "vine", status: "warn", detail: left }, path ? "An older vine comes first on your PATH" : "vine isn't on your PATH yet");
  } else
    jobs.push({
      step: "vine",
      doing: path ? `Updating the vine command from ${have || "an unknown version"} to ${d.version}` : "Installing the vine command",
      does: path ? "a newer vine command" : "the vine command",
      commands: [["npm", ["install", "-g", `vine-context@${d.version}`]]],
    });

  if (o.agents === "other") record({ step: "agents", status: "skipped", detail: "no plugin (--agent other): add vine to your own agent with the lines at the end" }, "");
  else if (!wanted.length) record({ step: "agents", status: "skipped", detail: "no Claude Code or Codex found on your PATH: add vine to your own agent with the lines at the end" }, "No Claude Code or Codex here. The settings for other agents are at the end.");
  for (const { a, here, has, market } of seen.agents) {
    const { title, marketplaceAdd, install } = AGENTS[a];
    if (!here) record({ step: `plugin:${a}`, status: "skipped", detail: `${title} (\`${a}\`) isn't on your PATH` });
    else if (has) record({ step: `plugin:${a}`, status: "ok", detail: `${title} has the Vine plugin` });
    else {
      ui.line("ok", `Found ${title}`);
      jobs.push({ step: `plugin:${a}`, doing: `Adding the plugin to ${title}`, does: `the ${title} plugin`, commands: [...(market ? [] : ([[a, marketplaceAdd]] as Job["commands"])), [a, install]] });
    }
  }

  // 2. Ask, all at once.
  const cur = d.name.current();
  // A guess is only a fallback, so it isn't saved when kept: a better name found later replaces it.
  const guessed = cur.source === "login" || cur.source === "generated";
  let name = cur.name;
  if (cur.source !== "VINE_USER" && !dry)
    name = (await ui.prompt.ask(guessed ? "Your name, as your team will see it" : "Your name, as your team sees it", cur.name)).trim().slice(0, 60) || cur.name;

  const listed = () => jobs.flatMap((j) => text(j.commands));
  let go = true;
  if (jobs.length && !dry) {
    const adds = `adds ${both([jobs.slice(0, -1).map((j) => j.does).join(", "), jobs.at(-1)!.does].filter(Boolean))}`;
    const pick = await ui.prompt.choose("Set up Vine on this computer?", [{ label: "Yes, set it up", hint: adds }, "Show me the commands first", "Not now"], 0);
    if (pick === 1) {
      ui.line("info", ["This would run:", ...listed().map((c) => `  ${c}`)].join("\n"));
      go = (await ui.prompt.choose("Run them?", ["Yes, set it up", "Not now"], 0)) === 0;
    } else go = pick === 0;
  }
  if (!go) {
    for (const j of jobs) record({ step: j.step, status: "skipped", detail: `not now (${text(j.commands).join(" && ")})` }, "");
    ui.outro("Nothing was changed.");
    ui.next(["Set it up any time:", "", `  ${again(d)}`]);
    return 0;
  }

  const autostart: Job | undefined =
    d.platform === "darwin" && !d.autostartOn() ? { step: "autostart", doing: "Turning on syncing at login", does: "syncing at login", commands: [[d.which("vine") ?? "vine", ["autostart", "on"]]] } : undefined;
  const wantAutostart = autostart && (dry || (await ui.prompt.confirm("Keep shared contexts syncing after you restart this Mac?", true)));

  // 3. Do it.
  for (const j of jobs) {
    const commands = text(j.commands);
    if (dry) {
      record({ step: j.step, status: "would", detail: `would add ${j.does}`, commands }, [`Would add ${j.does}`, ...commands.map((c) => `  ${c}`)].join("\n"));
      continue;
    }
    const r = await work(j);
    if (j.step === "vine") {
      if (!r.ok) {
        const { what, fix } = npmTrouble(r.output, d);
        record({ step: "vine", status: "failed", detail: what, commands });
        ui.detail(`${fix}${logged(r.output)}`);
        // The plugin is no use without it, so there is nothing worth carrying on with.
        ui.outro("Vine isn't set up yet.");
        return 1;
      }
      // npm can succeed and still leave vine out of reach: its global folder isn't on every PATH (nvm, a custom prefix).
      const now = d.which("vine");
      const nowHave = now ? (await d.query(now, ["--version"])).stdout.trim() : "";
      if (!now) {
        left = `vine is installed, but your terminal can't find it: npm's global folder isn't on your PATH. \`npm prefix -g\` shows the folder: add ${d.platform === "win32" ? "that folder" : "the bin folder inside it"} to your PATH, then open a new terminal.`;
        record({ step: "vine", status: "warn", detail: left, commands }, `vine ${d.version} installed, but it isn't on your PATH yet`);
      } else if (nowHave && older(nowHave, d.version)) {
        const prefix = (await d.query("npm", ["prefix", "-g"])).stdout.trim();
        const fresh = prefix ? (d.platform === "win32" ? `${prefix}\\vine.cmd` : `${prefix}/bin/vine`) : "";
        [agentVine, agentNote] = await newerVine(d, fresh, now, nowHave);
        left = `An older vine comes first on your PATH (${now}, ${nowHave}). Remove it, or put npm's global folder (\`npm prefix -g\`) ahead of it.`;
        record({ step: "vine", status: "warn", detail: left, commands }, `vine ${d.version} installed, but an older one comes first on your PATH`);
      } else {
        agentVine = now;
        record({ step: "vine", status: "done", detail: `vine ${d.version} installed`, commands });
      }
    } else {
      const { title } = AGENTS[j.step.slice("plugin:".length) as Agent];
      record({ step: j.step, status: r.ok ? "done" : "failed", detail: r.ok ? `${title} plugin added` : `couldn't add the plugin to ${title}`, commands });
      if (!r.ok) ui.detail(`Try it yourself to see why:\n${commands.map((c) => `  ${c}`).join("\n")}${logged(r.output)}`);
    }
  }

  if (cur.source === "VINE_USER") record({ step: "name", status: "ok", detail: `${cur.name} (from VINE_USER)` }, `Your name is ${cur.name} (from VINE_USER)`);
  else if (cur.source === "chosen" && name === cur.name) record({ step: "name", status: "ok", detail: name }, "");
  else if (guessed && name === cur.name) record({ step: "name", status: "skipped", detail: `using ${name} for now; set your own with \`vine setup\`` }, dry ? "" : `You're ${name} for now. Run vine setup again to change it.`);
  else if (dry) record({ step: "name", status: "would", detail: `would save ${name} as your name` });
  else {
    d.name.set(name);
    record({ step: "name", status: "done", detail: `saved ${name} as your name` }, "");
  }

  if (d.platform !== "darwin") record({ step: "autostart", status: "skipped", detail: "autostart is for macOS; elsewhere run `vine up` from your login scripts" }, "");
  else if (!autostart) record({ step: "autostart", status: "ok", detail: "contexts already sync after a restart" });
  else if (!wantAutostart) record({ step: "autostart", status: "skipped", detail: "autostart off (`vine autostart on` turns it on)" }, "");
  else {
    // The global vine, not this (possibly npx) copy: the launch agent must outlive it.
    const vine = d.which("vine");
    autostart.commands = [[vine ?? "vine", ["autostart", "on"]]];
    const commands = text(autostart.commands);
    if (dry) record({ step: "autostart", status: "would", detail: "would turn autostart on", commands }, ["Would keep contexts syncing after a restart", ...commands.map((c) => `  ${c}`)].join("\n"));
    else {
      const r = vine ? await work(autostart) : { ok: false, output: "" };
      record({ step: "autostart", status: r.ok ? "done" : "failed", detail: r.ok ? "contexts will sync after a restart" : "couldn't turn on syncing at login (`vine autostart on` tries again)", commands });
    }
  }

  // 4. Check.
  {
    const r = await ui.working("Checking this computer", () => d.doctor());
    const bad = r.checks.filter((c) => c.level === "fail");
    record(
      bad.length
        ? { step: "doctor", status: "failed", detail: `${bad.length} check(s) failed: ${bad.map((c) => c.name).join(", ")} (\`vine doctor\` shows them)` }
        : { step: "doctor", status: "ok", detail: "this computer can run Vine" },
    );
    // Only the checks that have something to say.
    for (const c of r.checks) if (c.level !== "ok") ui.line(c.level === "fail" ? "failed" : "warn", `${c.name}: ${c.detail}`);
  }

  const set = d.turn.summary();
  const { n, turn } = await ui.working("Checking your network", async () => {
    const [n, turn] = await Promise.all([d.network(), set.source !== "env" && set.turn && !o.turn ? d.turn.check() : undefined]);
    return { n, turn };
  });
  const relayed = set.source === "env" ? Boolean(set.turn) : Boolean(turn?.ok);
  if (n.relaysUp === 0)
    record({ step: "network", status: "failed", detail: "no Nostr relay reachable" }, "Couldn't reach the servers that help members find each other.\nCheck your connection or firewall. vine doctor shows more.");
  else if (!n.needsTurn) record({ step: "network", status: "ok", detail: "your network allows direct connections" });
  else if (relayed) record({ step: "network", status: "ok", detail: "this network may block direct connections, and your TURN server covers that" });
  else
    record(
      { step: "network", status: "warn", detail: "this network will likely need TURN" },
      ["This network may block direct connections. Vine works, but you may need a relay to reach some people.", ...(o.turn && o.turn !== "none" ? [] : ["Set one up when you need it:", "  vine turn set --provider cloudflare"])].join("\n"),
    );

  // TURN: what was asked for, or a repair of what's there.
  let choice = o.turn;
  if (set.source === "env") {
    record({ step: "turn", status: "ok", detail: `VINE_ICE is set and replaces the TURN setting (${set.turn ?? "no TURN server"})` });
    choice = undefined;
  } else if (turn?.ok) record({ step: "turn", status: "ok", detail: `${set.turn} is set and lent a relay address` }, "Your TURN server works");
  else if (turn) {
    if (set.provider === "cloudflare" && ui.prompt.interactive) {
      ui.line("warn", `${set.turn} is set, but it doesn't work: ${turn.error}`);
      choice = "cloudflare"; // repair it
    } else record({ step: "turn", status: "warn", detail: `${set.turn} is set, but it doesn't work: ${turn.error}. \`vine turn set\` sets it again` });
  } else if (!choice || choice === "none") {
    record({ step: "turn", status: n.needsTurn ? "warn" : "skipped", detail: n.needsTurn ? "no TURN server: some members may not be able to connect (`vine turn set --provider cloudflare` adds one)" : "no TURN server (not needed here)" }, "");
  }
  if (choice === "cloudflare") {
    if (!dry && !ui.prompt.interactive)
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

  // 5. The one thing to do next.
  const failed = steps.filter((s) => s.status === "failed").length;
  if (dry) {
    ui.outro("Nothing was changed.");
    ui.next(["To set it up:", "", `  ${again(d)}`]);
    return failed ? 1 : 0;
  }
  if (failed) {
    ui.outro(failed === 1 ? "Almost there. One thing needs fixing first." : `Almost there. ${failed} things need fixing first.`);
    ui.next([...(left ? [left, ""] : []), "Do what it says above, then run:", "", `  ${again(d)}`]);
    return 1;
  }
  const titles = (which: StepStatus[]) => steps.filter((s) => s.step.startsWith("plugin:") && which.includes(s.status)).map((s) => AGENTS[s.step.slice("plugin:".length) as Agent].title);
  const fresh = titles(["done"]);
  const agents = titles(["done", "ok"]);
  ui.outro(left ? "One step left." : "Vine is ready.");
  ui.next([
    ...(left ? [left, ""] : []),
    ...(agents.length ? [] : otherAgentLines(agentVine, agentNote)),
    !agents.length ? "Then restart your agent and tell it:" : fresh.length ? `Restart ${both(fresh)}, then say:` : `In ${agents.join(" or ")}, say:`,
    "",
    "  start a context called team-dinner",
    "",
    "To bring someone in, say: invite Sam",
    ...(agents.length ? ["", "Using Cursor or another agent too? See its settings:", "  vine setup --agent other"] : []),
  ]);
  return 0;
}

/** Starts a command without blocking, so a spinner can turn meanwhile, and gathers what it prints. Asks nothing: there is no terminal for it. */
function start(cmd: string, args: string[], signal: AbortSignal): Promise<RunResult> {
  return new Promise((done) => {
    // npm, claude and codex are .cmd files on Windows, which only a shell can start.
    const shell = process.platform === "win32";
    const child = spawn(shell && cmd.includes(" ") ? `"${cmd}"` : cmd, args, {
      stdio: ["ignore", "pipe", "pipe"],
      shell,
      signal,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes" },
    });
    let stdout = "";
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (t: string) => {
      stdout += t;
      output += t;
    });
    child.stderr.setEncoding("utf8").on("data", (t: string) => (output += t));
    child.on("error", (e) => done({ status: null, stdout, output: `${output}${e.message}\n` }));
    child.on("close", (status) => done({ status, stdout, output }));
  });
}

async function realDeps(o: SetupOptions, ui: Ui): Promise<SetupDeps> {
  const [{ defaultDataDir }, identity, ice, { existsSync, mkdtempSync, writeFileSync }, { homedir, tmpdir }, { join, delimiter }] = await Promise.all([
    import("../core/graph.js"),
    import("../core/identity.js"),
    import("../p2p/ice.js"),
    import("node:fs"),
    import("node:os"),
    import("node:path"),
  ]);
  const dataDir = defaultDataDir();
  const { prompt } = ui;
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
    ui,
    which,
    query: (cmd, args) => start(cmd, args, AbortSignal.timeout(30_000)),
    run: start,
    keepLog: (text) => {
      try {
        const file = join(mkdtempSync(join(tmpdir(), "vine-setup-")), "setup.log");
        writeFileSync(file, text, { mode: 0o600 });
        return file;
      } catch {
        return undefined;
      }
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
        return setupCloudflare({ dataDir, prompt, say: (l) => ui.detail(l), dryRun });
      },
      custom: async () => {
        const { keychainTool } = await import("../core/secret.js");
        try {
          const where = await prompt.ask("TURN server (host or host:port)");
          const { host, port } = ice.parseHostPort(where);
          const username = await prompt.ask("Username");
          const transport = (["udp", "tcp", "tls"] as const)[await prompt.choose("How is it reached?", ["UDP (usual)", "TCP", "TLS"], 0)];
          const store = keychainTool() ? "keychain" : "file";
          const password = await prompt.hidden(`Password for ${username} on ${host} (typed unseen)`);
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

const SETUP_USAGE = `Usage: vine setup [--yes] [--agent claude|codex|other] [--turn cloudflare|custom|none] [--json] [--dry-run]
  (or, before vine is installed: npx vine-context setup, or the installer in the README)

Sets this machine up for Vine Context, and repairs it when run again:
installs the vine command and your agents' plugin, confirms your name, checks
the machine and the network, and offers autostart at login (macOS).

  --yes        take the default answer to every question (secrets are still typed, unseen)
  --agent      which agents get the plugin (comma-separated); default: those found.
               other: no plugin, and print the settings for Cursor or any other agent
  --turn       set up a TURN server too: cloudflare, or custom for your own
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
  // "none" is what it was called before 0.6.
  const agents = agentArg === undefined ? undefined : agentArg === "other" || agentArg === "none" ? ("other" as const) : (agentArg.split(",").map((s) => s.trim()) as Agent[]);
  const turn = values.turn as TurnChoice | undefined;
  if ((Array.isArray(agents) && agents.some((a) => !(a in AGENTS))) || (turn && !["cloudflare", "custom", "none"].includes(turn))) {
    console.error(SETUP_USAGE);
    return 2;
  }
  const o: SetupOptions = { yes: Boolean(values.yes), agents, turn, json: Boolean(values.json), dryRun: Boolean(values["dry-run"]) };
  const { terminalUi } = await import("./ui.js");
  const ui = await terminalUi({ stderr: o.json });
  if (o.yes) ui.prompt = defaultsPrompter(ui.prompt);
  const deps = await realDeps(o, ui);
  try {
    const r = await runSetup(o, deps);
    if (o.json) console.log(JSON.stringify({ version: deps.version, dryRun: Boolean(o.dryRun), steps: r.steps }, null, 2));
    // Stopped: whatever was still running doesn't hold the terminal.
    if (r.exitCode === INTERRUPTED) process.exit(INTERRUPTED);
    return r.exitCode;
  } catch (e) {
    console.error((e as Error).message);
    return 1;
  }
}
