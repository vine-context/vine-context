// `vine setup`: each step looks first and does only what's missing; a dry run
// changes nothing; commands are printed before they run.

import { describe, expect, it } from "vitest";
import { Cancelled } from "../src/cli/prompt.js";
import { plainUi } from "../src/cli/ui.js";
import { older, runSetup, type SetupDeps, type SetupOptions } from "../src/cli/setup.js";

interface World {
  onPath: Record<string, string>;
  vineVersion?: string;
  claudePlugins?: string;
  claudeMarkets?: string;
  codexPlugins?: string;
  codexMarkets?: string;
  name?: { name: string; source: import("../src/core/identity.js").NameSource };
  needsTurn?: boolean;
  turn?: { turn: string | null; provider?: "cloudflare" | "custom"; source?: "default" | "setting" | "env"; works?: boolean };
  autostart?: boolean;
  platform?: NodeJS.Platform;
  interactive?: boolean;
  choose?: number[];
}

function fake(w: World) {
  const ran: string[] = [];
  const said: string[] = [];
  const named: string[] = [];
  const cloudflare: { dryRun: boolean }[] = [];
  const chooseAnswers = [...(w.choose ?? [])];
  const deps: SetupDeps = {
    ui: plainUi((l) => said.push(l), {
      width: 400,
      prompt: {
        interactive: w.interactive ?? true,
        ask: async (_q, def) => def ?? "",
        hidden: async () => "",
        choose: async (_q, _c, def = 0) => chooseAnswers.shift() ?? def,
        confirm: async (_q, def = true) => def,
      },
    }),
    keepLog: () => "/tmp/setup.log",
    which: (c) => w.onPath[c],
    query: async (cmd, args) => {
      const k = `${cmd.split("/").pop()} ${args.join(" ")}`;
      const out: Record<string, string | undefined> = {
        "vine --version": w.vineVersion,
        "claude plugin list": w.claudePlugins,
        "claude plugin marketplace list": w.claudeMarkets,
        "codex plugin list": w.codexPlugins,
        "codex plugin marketplace list": w.codexMarkets,
      };
      return { status: 0, stdout: out[k] ?? "" };
    },
    run: async (cmd, args) => {
      ran.push([cmd, ...args].join(" "));
      return { status: 0, stdout: "" };
    },
    platform: w.platform ?? "darwin",
    dataDir: "/nowhere",
    viaNpx: true,
    version: "0.2.0",
    doctor: async () => ({ checks: [{ name: "node", level: "ok", detail: "22" }], failed: 0 }),
    network: async () => ({ stun: [], relays: [], nat: w.needsTurn ? "symmetric" : "direct", needsTurn: Boolean(w.needsTurn), relaysUp: 5, summary: "net summary" }),
    name: { current: () => w.name ?? { name: "Craig", source: "git" }, set: (n) => void named.push(n) },
    turn: {
      summary: () => ({ stun: [], turn: w.turn?.turn ?? null, source: w.turn?.source ?? (w.turn?.turn ? "setting" : "default"), ...(w.turn?.provider ? { provider: w.turn.provider } : {}) }),
      check: async () => (w.turn?.works ? { ok: true, relay: "1.2.3.4:5" } : { ok: false, error: "no relay" }),
      cloudflare: async (o) => (cloudflare.push(o), { ok: true, relay: "1.2.3.4:5", created: true }),
      custom: async () => ({ ok: true, relay: "1.2.3.4:5", label: "t:3478 (udp)" }),
    },
    autostartOn: () => Boolean(w.autostart),
  };
  return { deps, ran, said, named, cloudflare, run: (o: SetupOptions = {}) => runSetup(o, deps) };
}

const step = (steps: { step: string }[], name: string) => steps.find((s) => s.step === name) as unknown as { status: string; detail: string; commands?: string[] };

describe("vine setup", () => {
  it("on a fresh machine: installs vine and the plugin, saves the name, turns on autostart, printing each command first", async () => {
    const f = fake({ onPath: { claude: "/bin/claude" } });
    // vine appears once npm has installed it.
    const run = f.deps.run;
    f.deps.run = (cmd, args, signal) => {
      if (cmd === "npm") f.deps.which = (c) => ({ claude: "/bin/claude", vine: "/usr/local/bin/vine" })[c];
      return run(cmd, args, signal);
    };
    const r = await f.run();
    expect(f.ran).toEqual([
      "npm install -g vine-context@0.2.0",
      "claude plugin marketplace add vine-context/vine-context",
      "claude plugin install vine-context@vine-context",
      "/usr/local/bin/vine autostart on",
    ]);
    for (const cmd of f.ran) expect(f.said.join("\n")).toContain(`$ ${cmd}`);
    expect(f.named).toEqual(["Craig"]);
    expect(step(r.steps, "plugin:claude").status).toBe("done");
    expect(step(r.steps, "turn").status).toBe("skipped"); // the network looks fine: the default is skip
    expect(r.exitCode).toBe(0);
  });

  it("with neither Claude Code nor Codex: prints what any other MCP agent needs, with vine's full path", async () => {
    const f = fake({ onPath: { vine: "/opt/bin/vine" }, vineVersion: "0.2.0", autostart: true });
    const r = await f.run();
    const said = f.said.join("\n");
    expect(step(r.steps, "agents")).toMatchObject({ status: "skipped", detail: expect.stringContaining("add vine to your own agent") });
    expect(said).toContain("/opt/bin/vine mcp");
    expect(said).toContain('"command": "/opt/bin/vine"');
    expect(said).toContain("GUIDE.md#other-mcp-agents");
    // No other agent's own command is offered as the example.
    expect(said).not.toContain("claude mcp add");
    expect(r.exitCode).toBe(0);
  });

  it("says how to see another agent's settings when it set up Claude Code or Codex", async () => {
    const f = fake({ onPath: { vine: "/bin/vine", claude: "/bin/claude" }, plugin: true, vineVersion: "0.2.0", name: { name: "Sam", source: "identity" }, autostart: true });
    await f.run({});
    expect(f.said.join("\n")).toContain("See its settings:\n  vine setup --agent other");
    expect(f.said.join("\n")).not.toContain("mcpServers");
  });

  it("asks for a name when the one it found is a guess, and doesn't save the guess when it's kept", async () => {
    const f = fake({ onPath: { vine: "/bin/vine" }, vineVersion: "0.2.0", name: { name: "Brisk Otter", source: "generated" }, autostart: true });
    const r = await f.run({ agents: "other" });
    expect(f.named).toEqual([]);
    expect(step(r.steps, "name")).toMatchObject({ status: "skipped", detail: expect.stringContaining("Brisk Otter for now") });
    // A name found on the computer account is kept as theirs, like git's.
    const g = fake({ onPath: { vine: "/bin/vine" }, vineVersion: "0.2.0", name: { name: "Craig Deverall", source: "os" }, autostart: true });
    await g.run({ agents: "other" });
    expect(g.named).toEqual(["Craig Deverall"]);
  });

  it("run again on a set-up machine: changes nothing", async () => {
    const f = fake({
      onPath: { vine: "/usr/local/bin/vine", claude: "/bin/claude", codex: "/bin/codex" },
      vineVersion: "0.2.0",
      claudePlugins: "  ❯ vine-context@vine-context\n    Version: 0.2.0",
      codexPlugins: "vine-context@vine-context  installed, enabled  0.2.0",
      name: { name: "Craig", source: "chosen" },
      turn: { turn: "Cloudflare Realtime TURN (turn.cloudflare.com)", provider: "cloudflare", works: true },
      autostart: true,
    });
    const r = await f.run();
    expect(f.ran).toEqual([]);
    expect(f.named).toEqual([]);
    expect(f.cloudflare).toEqual([]);
    expect(r.steps.every((s) => s.status === "ok")).toBe(true);
  });

  it("repairs a Cloudflare setting that stopped working", async () => {
    const f = fake({ onPath: { vine: "/bin/vine" }, vineVersion: "0.2.0", turn: { turn: "Cloudflare", provider: "cloudflare", works: false }, autostart: true });
    const r = await f.run({ agents: "other" });
    expect(f.cloudflare).toEqual([{ dryRun: false }]);
    expect(step(r.steps, "turn").status).toBe("done");
  });

  it("says when the network needs TURN, but asks for nothing: it's set up only with --turn", async () => {
    const f = fake({ onPath: { vine: "/bin/vine" }, vineVersion: "0.2.0", needsTurn: true, autostart: true });
    const r = await f.run({ agents: "other" });
    expect(f.said.join("\n")).toContain("This network may block direct connections.");
    expect(f.cloudflare).toHaveLength(0);
    expect(step(r.steps, "network").status).toBe("warn");
    expect(step(r.steps, "turn")).toMatchObject({ status: "warn", detail: expect.stringContaining("vine turn set --provider cloudflare") });
    expect(r.exitCode).toBe(0);
    // Asking for it sets it up.
    const g = fake({ onPath: { vine: "/bin/vine" }, vineVersion: "0.2.0", needsTurn: true, autostart: true });
    await g.run({ agents: "other", turn: "cloudflare" });
    expect(g.cloudflare).toHaveLength(1);
  });

  it("--turn none is respected even when TURN looks needed, and says so", async () => {
    const f = fake({ onPath: { vine: "/bin/vine" }, vineVersion: "0.2.0", needsTurn: true, autostart: true });
    const r = await f.run({ agents: "other", turn: "none" });
    expect(f.cloudflare).toHaveLength(0);
    expect(step(r.steps, "turn")).toMatchObject({ status: "warn" });
  });

  it("Ctrl-C stops at once, whatever was being asked, and says what was already done", async () => {
    const f = fake({ onPath: { claude: "/bin/claude", vine: "/bin/vine" }, vineVersion: "0.2.0", autostart: true });
    f.deps.turn.cloudflare = async () => {
      throw new Cancelled();
    };
    const r = await f.run({ turn: "cloudflare" });
    const said = f.said.join("\n");
    expect(r.exitCode).toBe(130);
    expect(step(r.steps, "turn")).toBeUndefined();
    expect(said).toMatch(/Stopped\. These were already done, and stay:\n- Claude Code plugin added/);
    expect(said).not.toContain("Vine is ready");

    const g = fake({ onPath: {} });
    g.deps.ui.prompt.choose = async () => {
      throw new Cancelled();
    };
    expect((await g.run()).exitCode).toBe(130);
    expect(g.said.join("\n")).toContain("Nothing was changed.");

    // While npm is at work: it may have got part of the way.
    const h = fake({ onPath: {} });
    h.deps.run = async () => {
      throw new Cancelled();
    };
    expect((await h.run()).exitCode).toBe(130);
    expect(h.said.join("\n")).toContain("Stopped while installing the vine command, which may be half done.");
  });

  it("ends on what to do next, and leaves out other agents' settings when it set one up", async () => {
    const f = fake({ onPath: { claude: "/bin/claude", vine: "/bin/vine" }, vineVersion: "0.2.0", autostart: true });
    await f.run();
    const said = f.said.join("\n");
    expect(said).not.toContain("mcpServers");
    expect(said.slice(said.indexOf("Vine is ready."))).toContain("Restart Claude Code, then say:");
    const g = fake({ onPath: { vine: "/bin/vine" }, vineVersion: "0.2.0", autostart: true });
    await g.run();
    const other = g.said.join("\n");
    expect(other.indexOf("mcpServers")).toBeGreaterThan(0);
    expect(other.indexOf("mcpServers")).toBeLessThan(other.indexOf("start a context called"));
  });

  it("asks once before changing anything: it can show the commands first, and no means nothing is touched", async () => {
    const no = fake({ onPath: { claude: "/bin/claude" }, choose: [2] });
    const r = await no.run();
    expect(no.ran).toEqual([]);
    expect(no.named).toEqual([]);
    expect(r.exitCode).toBe(0);
    expect(no.said.join("\n")).toContain("Nothing was changed.");

    const show = fake({ onPath: { claude: "/bin/claude" }, choose: [1, 1] });
    await show.run();
    expect(show.ran).toEqual([]);
    expect(show.said.join("\n")).toMatch(/This would run:\n\s+npm install -g vine-context@0\.2\.0\n\s+claude plugin marketplace add/);
  });

  it("when npm can't install vine: says why in a line and the way out, keeps npm's own output in a file, and stops", async () => {
    const tried = async (output: string) => {
      const f = fake({ onPath: { claude: "/bin/claude" } });
      let kept = "";
      f.deps.keepLog = (t) => ((kept = t), "/tmp/x/setup.log");
      f.deps.run = async (cmd) => (f.ran.push(cmd), { status: 1, stdout: "", output });
      const r = await f.run();
      expect(r.exitCode).toBe(1);
      expect(f.ran).toEqual(["npm"]);
      expect(kept).toContain(output);
      const said = f.said.join("\n");
      expect(said).toContain("Full output: /tmp/x/setup.log");
      expect(said).toContain("Vine isn't set up yet.");
      return said;
    };
    const denied = await tried("npm error code EACCES\nnpm error syscall mkdir\nnpm error path /usr/lib/node_modules");
    expect(denied).toContain("FAIL  npm isn't allowed to write");
    expect(denied).toMatch(/^\s+curl .*install\.sh \| sh$/m);
    expect(denied).not.toContain("syscall");
    expect(await tried("npm error code ENOTFOUND")).toContain("couldn't reach its registry");
    expect(await tried("npm error code ETARGET")).toContain("doesn't have vine-context 0.2.0 yet");
    expect(await tried("npm error something odd")).toContain("something odd");
  });

  it("gives other agents the vine it just installed, not npx", async () => {
    const f = fake({ onPath: {}, autostart: true });
    const run = f.deps.run;
    f.deps.run = (cmd, args, signal) => {
      if (cmd === "npm") f.deps.which = (c) => ({ vine: "/usr/local/bin/vine" })[c];
      return run(cmd, args, signal);
    };
    await f.run({ agents: "other" });
    expect(f.said.join("\n")).toContain('"command": "/usr/local/bin/vine"');
  });

  it("a dry run runs nothing and saves nothing, but lists what it would run", async () => {
    const f = fake({ onPath: { claude: "/bin/claude", codex: "/bin/codex" }, needsTurn: true });
    const r = await f.run({ dryRun: true });
    expect(f.ran).toEqual([]);
    expect(f.named).toEqual([]);
    expect(f.cloudflare).toEqual([]);
    expect(r.steps.flatMap((s) => s.commands ?? [])).toEqual([
      "npm install -g vine-context@0.2.0",
      "claude plugin marketplace add vine-context/vine-context",
      "claude plugin install vine-context@vine-context",
      "codex plugin marketplace add vine-context/vine-context",
      "codex plugin add vine-context@vine-context",
      "vine autostart on",
    ]);
    expect(f.said.join("\n")).toContain("Nothing was changed.");
  });

  it("skips the marketplace when it's already added, and --agent picks the agents", async () => {
    const f = fake({ onPath: { vine: "/bin/vine", claude: "/c", codex: "/x" }, vineVersion: "0.2.0", codexMarkets: "vine-context   /root/x\n", autostart: true });
    await f.run({ agents: ["codex"] });
    expect(f.ran).toEqual(["codex plugin add vine-context@vine-context"]);
  });

  it("from the installer's bundle: never reaches for npm, and says how to put vine on the PATH", async () => {
    const f = fake({ onPath: {} });
    f.deps.bundle = "/home/sam/.local/share/vine-context";
    const r = await f.run({ agents: "other" });
    expect(f.ran.filter((c) => c.startsWith("npm"))).toEqual([]);
    expect(step(r.steps, "vine").status).toBe("warn");
    expect(step(r.steps, "vine").detail).toMatch(/isn't on your PATH.*install\.sh \| sh.*\/home\/sam\/\.local\/share\/vine-context\/bin\/vine/);
  });

  it("from the Windows installer's bundle: names the PowerShell installer and the bin folder for the PATH", async () => {
    const f = fake({ onPath: {}, platform: "win32" });
    f.deps.bundle = "C:\\Users\\Sam\\AppData\\Local\\vine-context";
    const r = await f.run({ agents: "other" });
    expect(f.ran.filter((c) => c.startsWith("npm"))).toEqual([]);
    expect(step(r.steps, "vine").detail).toMatch(/isn't on your PATH.*install\.ps1 \| iex.*C:\\Users\\Sam\\AppData\\Local\\vine-context\\bin to your PATH/);
  });

  it("from the installer's bundle, behind an older vine on the PATH: says which one to remove", async () => {
    const f = fake({ onPath: { vine: "/usr/local/bin/vine" }, vineVersion: "0.1.0" });
    f.deps.bundle = "/home/sam/.local/share/vine-context";
    const r = await f.run({ agents: "other" });
    expect(f.ran.filter((c) => c.startsWith("npm"))).toEqual([]);
    expect(step(r.steps, "vine").detail).toMatch(/Another vine comes first on your PATH \(\/usr\/local\/bin\/vine, 0\.1\.0\).*npm uninstall -g vine-context/);
  });

  it("installs vine with npm, but npm's global folder isn't on the PATH: warns, and gives other agents npx lines", async () => {
    const f = fake({ onPath: {}, autostart: true });
    const r = await f.run({ agents: "other" });
    expect(f.ran).toEqual(["npm install -g vine-context@0.2.0"]);
    expect(step(r.steps, "vine")).toMatchObject({ status: "warn", detail: expect.stringMatching(/can't find it.*npm prefix -g.*bin folder/) });
    const said = f.said.join("\n");
    // A bare `vine` wouldn't start; `-y` keeps npx from asking a question nobody can answer.
    expect(said).toContain("npx -y vine-context mcp");
    expect(said).toContain('"command": "npx", "args": ["-y", "vine-context", "mcp"]');
    expect(said).not.toMatch(/"command": "vine"/);
  });

  it("upgrades vine with npm, but the older one still comes first on the PATH: says so", async () => {
    const f = fake({ onPath: { vine: "/bin/vine" }, vineVersion: "0.1.0", autostart: true });
    const r = await f.run({ agents: "other" });
    expect(step(r.steps, "vine")).toMatchObject({ status: "warn", detail: expect.stringContaining("An older vine comes first on your PATH (/bin/vine, 0.1.0)") });
  });

  it("upgrades vine with npm behind an older one: other agents' settings name the new vine by its full path", async () => {
    const f = fake({ onPath: { vine: "/home/box/.local/bin/vine" }, vineVersion: "0.1.0", autostart: true });
    const query = f.deps.query;
    f.deps.query = async (cmd, args) => {
      const k = `${cmd} ${args.join(" ")}`;
      if (k === "npm prefix -g") return { status: 0, stdout: "/usr/local\n" };
      if (k === "/usr/local/bin/vine --version") return { status: 0, stdout: "0.2.0\n" };
      return query(cmd, args);
    };
    await f.run({ agents: "other" });
    const said = f.said.join("\n");
    expect(said).toContain('"command": "/usr/local/bin/vine", "args": ["mcp"]');
    expect(said).not.toContain('"command": "/home/box/.local/bin/vine"');
  });

  it("behind an older vine it can't get past: other agents' settings say they start the old one", async () => {
    const f = fake({ onPath: { vine: "/bin/vine" }, vineVersion: "0.1.0", autostart: true });
    await f.run({ agents: "other" });
    expect(f.said.join("\n")).toMatch(/older vine comes first on your PATH \(\/bin\/vine, 0\.1\.0\): until it's removed, these settings start that one/);
  });

  it("from the installer's bundle behind an older vine: other agents' settings name the bundle's vine", async () => {
    const f = fake({ onPath: { vine: "/usr/local/bin/vine" }, vineVersion: "0.1.0" });
    f.deps.bundle = "/home/sam/.local/share/vine-context";
    const query = f.deps.query;
    f.deps.query = async (cmd, args) => (cmd === "/home/sam/.local/share/vine-context/bin/vine" ? { status: 0, stdout: "0.2.0" } : query(cmd, args));
    await f.run({ agents: "other" });
    expect(f.said.join("\n")).toContain('"command": "/home/sam/.local/share/vine-context/bin/vine"');
  });

  it("upgrades an older vine", async () => {
    const f = fake({ onPath: { vine: "/bin/vine" }, vineVersion: "0.1.0", autostart: true });
    const run = f.deps.run;
    f.deps.run = (cmd, args, signal) => {
      if (cmd === "npm") f.deps.query = async (c, a) => ({ status: 0, stdout: `${c} ${a.join(" ")}` === "/bin/vine --version" ? "0.2.0" : "" });
      return run(cmd, args, signal);
    };
    const r = await f.run({ agents: "other" });
    expect(f.ran).toEqual(["npm install -g vine-context@0.2.0"]);
    expect(step(r.steps, "vine").status).toBe("done");
  });

  it("won't take a TURN key without a terminal to type it in unseen", async () => {
    const f = fake({ onPath: { vine: "/bin/vine" }, vineVersion: "0.2.0", interactive: false, autostart: true });
    const r = await f.run({ agents: "other", turn: "cloudflare" });
    expect(f.cloudflare).toHaveLength(0);
    expect(step(r.steps, "turn")).toMatchObject({ status: "failed", detail: expect.stringContaining("vine turn set --provider cloudflare") });
    expect(r.exitCode).toBe(1);
  });

  it("leaves autostart alone off macOS", async () => {
    const f = fake({ onPath: { vine: "/bin/vine" }, vineVersion: "0.2.0", platform: "linux" });
    const r = await f.run({ agents: "other" });
    expect(step(r.steps, "autostart").status).toBe("skipped");
    expect(f.ran).toEqual([]);
  });

  it("compares versions", () => {
    expect(older("0.1.0", "0.2.0")).toBe(true);
    expect(older("0.10.0", "0.9.9")).toBe(false);
    expect(older("1.0.0", "1.0.0")).toBe(false);
  });
});
