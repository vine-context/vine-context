#!/usr/bin/env node
// Keeps every copy of vine's version the same as package.json's.
//
//   node scripts/sync-versions.mjs           write package.json's version into the other files
//   node scripts/sync-versions.mjs --check   change nothing; exit 1 if any file differs
//
// `npm version <patch|minor|major>` runs this (the "version" script), so one
// command bumps them all in one commit. The copies:
//   plugin/.claude-plugin/plugin.json   the Claude Code plugin's version: an install only updates when it changes
//   plugin/.codex-plugin/plugin.json    the Codex plugin's version
//   plugin/.mcp.json                    VINE_PLUGIN_VERSION, which tells `vine mcp` which plugin started it
//   server.json                         the MCP Registry entry: its own version, and the npm version it points at
//
// The embedder packages (optionalDependencies) keep their own version: they
// are built and published apart, and only when the embedder changes.

import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

/** Each copy: its file, and the pattern whose first group is the version to replace. */
export const COPIES = [
  { file: "plugin/.claude-plugin/plugin.json", pattern: /("version":\s*")([^"]*)(")/ },
  { file: "plugin/.codex-plugin/plugin.json", pattern: /("version":\s*")([^"]*)(")/ },
  { file: "plugin/.mcp.json", pattern: /("VINE_PLUGIN_VERSION":\s*")([^"]*)(")/ },
  { file: "server.json", pattern: /("source":\s*"github"\s*\},\s*"version":\s*")([^"]*)(")/ },
  { file: "server.json", pattern: /("identifier":\s*"vine-context",\s*"version":\s*")([^"]*)(")/ },
];

const check = process.argv.includes("--check");
const wrong = [];
for (const { file, pattern } of COPIES) {
  const path = join(root, file);
  const text = readFileSync(path, "utf8");
  const found = pattern.exec(text);
  if (!found) {
    wrong.push(`${file}: no version found`);
    continue;
  }
  if (found[2] === version) continue;
  if (check) wrong.push(`${file}: ${found[2]}, not ${version}`);
  else {
    writeFileSync(path, text.replace(pattern, `$1${version}$3`));
    console.log(`${file}: ${found[2]} -> ${version}`);
  }
}
if (wrong.length) {
  console.error(`Versions differ from package.json (${version}):\n  ${wrong.join("\n  ")}\nRun: node scripts/sync-versions.mjs`);
  process.exit(1);
}
if (check) console.log(`ok    every version is ${version}`);
