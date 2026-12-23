import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "tsup";

// One bundled ESM file per entry. Native packages stay external: they ship
// prebuilt binaries that a bundler cannot inline. werift (WebRTC, all
// TypeScript) is a dev dependency and is bundled in, so installs don't carry
// the media code it ships beside its data channels. So is @clack/prompts, which
// draws `vine setup`.
export default defineConfig({
  entry: { cli: "src/cli/index.ts" },
  format: ["esm"],
  platform: "node",
  target: "node20",
  bundle: true,
  // One file: lazily imported modules are inlined, not split into chunks with
  // hashed names. A long-running MCP server or host then never loads code from
  // dist/ after it starts, so a rebuild can't pull files out from under it.
  splitting: false,
  clean: true,
  sourcemap: true,
  // werift's CommonJS dependencies (multicast-dns, dns-packet) require Node's
  // own modules, which an ESM bundle can only do through a require of its own.
  banner: { js: '#!/usr/bin/env node\nimport { createRequire as __vineRequire } from "node:module";\nconst require = __vineRequire(import.meta.url);' },
  external: ["@relate/relate", "koffi"],
  noExternal: ["werift", /^@clack\//],
  esbuildPlugins: [
    {
      // Clack imports styleText from node:util, which Node 20.0 to 20.11 doesn't
      // have: in one file, that would stop all of vine from starting there.
      name: "clack-style",
      setup(build) {
const style = JSON.stringify(resolve("src/cli/style.ts"));
        build.onLoad({ filter: /[\\/]@clack[\\/].*\.mjs$/ }, (a) => ({ contents: readFileSync(a.path, "utf8").replace(/(["'])node:util\1/g, style) }));
      },
    },
  ],
});
