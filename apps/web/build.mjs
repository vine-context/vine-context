// Builds Vine Context for a browser into apps/web/dist: vine's own src/, with
// each Node part it imports pointed at its stand-in in platform/.
//   node apps/web/build.mjs
// VINE_WEB_DIST=<folder name> builds into that folder beside this file instead of dist,
// and VINE_WEB_ENTRIES=chattest,worker builds only those entry points: a test build that
// someone else's unfinished work on the app can't break.
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "package.json"));
const at = (name) => join(here, "platform", name);
const PARTS = {
  "node:crypto": at("crypto.ts"),
  "node:fs": at("fs.ts"),
  "node:path": at("path.ts"),
  "node:net": at("net.ts"),
  "node:os": at("node.ts"),
  "node:url": at("node.ts"),
  "node:child_process": at("node.ts"),
  "node:module": at("node.ts"),
  "node:dgram": at("node.ts"),
  "node:http": at("node.ts"),
  "node:events": require.resolve("events/"),
  ws: at("ws.ts"),
};

const out = join(here, (process.env.VINE_WEB_DIST ?? "dist").replace(/[^A-Za-z0-9._-]/g, "") || "dist");
const ENTRIES = { app: join(here, "app", "main.tsx"), bench: join(here, "bench.ts"), worker: join(here, "worker.ts"), selftest: join(here, "selftest.ts"), chattest: join(here, "chattest.ts") };
const wanted = process.env.VINE_WEB_ENTRIES?.split(",").filter((n) => n in ENTRIES);
await build({
  entryPoints: wanted?.length ? Object.fromEntries(wanted.map((n) => [n, ENTRIES[n]])) : ENTRIES,
  outdir: out,
  bundle: true,
  format: "esm",
  // The sentence model's runtime is loaded when first wanted, as a file of its own.
  splitting: true,
  chunkNames: "chunks/[name]-[hash]",
  platform: "browser",
  target: "es2022",
  minify: process.env.NODE_ENV !== "development",
  sourcemap: true,
  jsx: "automatic",
  define: { "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV === "development" ? "development" : "production") },
  // The interface's fonts (@squonkstack/ui) travel inside the stylesheet.
  loader: { ".yaml": "text", ".md": "text", ".woff2": "dataurl" },
  logLevel: "warning",
  plugins: [
    {
      name: "browser-parts",
      setup(b) {
        b.onResolve({ filter: /^(node:.*|ws)$/ }, (a) => {
          if (PARTS[a.path]) return { path: PARTS[a.path] };
          return { errors: [{ text: `${a.path} has no stand-in in apps/web/platform (imported by ${a.importer})` }] };
        });
        // WebRTC: src/p2p/rtc.ts runs werift in Node; here the page's RTCPeerConnection does it, for the worker.
        b.onResolve({ filter: /^\.\/rtc\.js$/ }, (a) => (/[\\/]src[\\/]p2p$/.test(a.resolveDir) ? { path: at("datachannel.ts") } : undefined));
        // The store: src/core/relate.ts loads the native module; here it is the WASM one.
        b.onResolve({ filter: /^\.\/relate\.js$/ }, (a) => (/[\\/]src[\\/]core$/.test(a.resolveDir) ? { path: at("relate.ts") } : undefined));
        // The search embedder: src/core/embed.ts loads a native addon; here the model runs under transformers.js.
        b.onResolve({ filter: /^\.\/embed\.js$/ }, (a) => (/[\\/]src[\\/]core$/.test(a.resolveDir) ? { path: at("embed.ts") } : undefined));
        // The platform's own packages are installed beside it, not beside src/.
        b.onResolve({ filter: /^(buffer|events|@noble\/.*|@relate\/relate-wasm|@huggingface\/transformers|@mlc-ai\/web-llm)$/ }, (a) => (a.pluginData === "here" ? undefined : b.resolve(a.path, { resolveDir: here, kind: a.kind, pluginData: "here" })));
      },
    },
  ],
});
mkdirSync(out, { recursive: true });
for (const page of ["index.html", "bench.html"]) copyFileSync(join(here, page), join(out, page));
// The tab's icon is the one vine's own views use (apps/favicon.svg); og.png is the picture a link to the page is shown with.
copyFileSync(join(here, "..", "favicon.svg"), join(out, "favicon.svg"));
copyFileSync(join(here, "og.png"), join(out, "og.png"));
// What makes the page installable: its manifest, icons and service worker (sw.js keeps the page's own files for opening offline).
for (const f of ["manifest.webmanifest", "sw.js"]) copyFileSync(join(here, f), join(out, f));
mkdirSync(join(out, "icons"), { recursive: true });
for (const f of ["icon-192.png", "icon-512.png", "maskable-512.png", "apple-touch-icon.png"]) copyFileSync(join(here, "icons", f), join(out, "icons", f));
writeFileSync(join(out, "selftest.html"), '<!doctype html><meta charset="utf-8"><title>selftest running</title><pre id="out">running…</pre><script type="module" src="./selftest.js"></script>\n');
writeFileSync(join(out, "chattest.html"), '<!doctype html><meta charset="utf-8"><title>chat test running</title><pre id="out">running…</pre><script type="module" src="./chattest.js"></script>\n');
copyFileSync(require.resolve("@relate/relate-wasm/relate_bg.wasm"), join(out, "relate_bg.wasm"));
// The example context that ships with vine (examples/data, made by scripts/make-examples.ts): its
// change log, its group, and the throwaway key of its creator. The page loads it into a profile of its own.
const example = join(here, "..", "..", "examples", "data");
const lines = readFileSync(join(example, "hosts", "vine-entry", "changes.jsonl"), "utf8").split("\n").filter(Boolean);
writeFileSync(
  join(out, "example.json"),
  JSON.stringify({ identity: JSON.parse(readFileSync(join(example, "identity.json"), "utf8")), group: JSON.parse(readFileSync(join(example, "hosts", "vine-entry", "group.json"), "utf8")), changes: lines.map((l) => JSON.parse(l)) }),
);
for (const f of ["app.js", "app.css", "worker.js", "relate_bg.wasm"]) if (existsSync(join(out, f))) console.log(`${f}: ${Math.round(statSync(join(out, f)).size / 1024)} KB`);
