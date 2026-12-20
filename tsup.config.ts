import { defineConfig } from "tsup";

// One bundled ESM file per entry. Native packages stay external: they ship
// prebuilt binaries that a bundler cannot inline. werift (WebRTC, all
// TypeScript) is a dev dependency and is bundled in, so installs don't carry
// the media code it ships beside its data channels.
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
  noExternal: ["werift"],
});
