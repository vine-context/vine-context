import { updateCommand } from "./install-kind.js";
// Vine has two numbers that are easy to confuse.
//
// The package version (package.json, and the same in both plugin manifests)
// says which release this is. Agents use the plugin's copy to decide whether
// an installed plugin needs updating, and the plugin starts whatever `vine` is
// on the PATH, so the two can drift apart on one machine: this file is how
// vine notices.
//
// The sync protocol number (SYNC_PROTOCOL, the `v` in a link's first frame and
// in the join handshake) says which machines can sync with each other. It
// changes only when a change to syncing breaks older machines, which is rare,
// and not with each release.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** The handshake version members and newcomers must share to link (see src/p2p/mesh.ts). */
export const SYNC_PROTOCOL = 3;

/** The environment variable the plugin's MCP settings pass: the plugin's own version. */
export const PLUGIN_VERSION_ENV = "VINE_PLUGIN_VERSION";

const parts = (v: string) => v.split(/[.+-]/).map((p) => (/^\d+$/.test(p) ? Number(p) : p));

/** Orders two versions: negative if `a` is the older. Numbers compare as numbers, anything else as text. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const [p, q] = [x[i] ?? 0, y[i] ?? 0];
    if (p === q) continue;
    if (typeof p === "number" && typeof q === "number") return p - q;
    return String(p) < String(q) ? -1 : 1;
  }
  return 0;
}

const UPDATE_PLUGIN = {
  "Claude Code": "`claude plugin marketplace update vine-context`, then `claude plugin update vine-context@vine-context`",
  Codex: "`codex plugin marketplace upgrade`, then `codex plugin remove vine-context@vine-context` and `codex plugin add vine-context@vine-context`",
};

/**
 * What to tell someone whose plugin and vine command are different versions;
 * nothing if they match or the plugin's isn't known. `agent`: whose plugin it
 * is, when that is known (vine mcp can't tell which agent started it).
 */
export function versionMismatch(plugin: string | undefined, vine: string, agent?: keyof typeof UPDATE_PLUGIN): string | undefined {
  if (!plugin || plugin === vine) return undefined;
  const whose = agent ? `${agent}'s` : "The agent's";
  if (compareVersions(plugin, vine) > 0) return `${whose} vine-context plugin is ${plugin}, but the vine command it runs is ${vine}, which is older. Update vine: \`${updateCommand()}\`.`;
  const how = agent ? UPDATE_PLUGIN[agent] : `Claude Code: ${UPDATE_PLUGIN["Claude Code"]}; Codex: ${UPDATE_PLUGIN.Codex}`;
  return `${whose} vine-context plugin is ${plugin}, but the vine command it runs is ${vine}, which is newer. Update the plugin (${how}), then restart the agent.`;
}

interface InstalledPlugin {
  agent: "Claude Code" | "Codex";
  version: string;
}

/** The vine-context plugins installed for this user's agents, read from where each agent keeps them. Best effort: none if a layout isn't recognised. */
export function installedPlugins(env: NodeJS.ProcessEnv = process.env, home = homedir()): InstalledPlugin[] {
  const found: InstalledPlugin[] = [];
  try {
    const file = join(env.CLAUDE_CONFIG_DIR ?? join(home, ".claude"), "plugins", "installed_plugins.json");
    const plugins = JSON.parse(readFileSync(file, "utf8")).plugins ?? {};
    for (const [id, installs] of Object.entries(plugins)) {
      if (!id.startsWith("vine-context@") || !Array.isArray(installs)) continue;
      for (const i of installs) if (typeof i?.version === "string") found.push({ agent: "Claude Code", version: i.version });
    }
  } catch {
    // Claude Code isn't here, or keeps its plugins another way
  }
  try {
    const dir = join(env.CODEX_HOME ?? join(home, ".codex"), "plugins", "cache", "vine-context", "vine-context");
    if (existsSync(dir)) {
      const versions = readdirSync(dir).filter((v) => /^\d/.test(v) && existsSync(join(dir, v, ".codex-plugin", "plugin.json")));
      const latest = versions.sort(compareVersions).at(-1);
      if (latest) found.push({ agent: "Codex", version: latest });
    }
  } catch {
    // Codex isn't here, or keeps its plugins another way
  }
  return found;
}
