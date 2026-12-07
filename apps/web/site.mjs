// Builds the page as it is published (GitHub Pages, .github/workflows/web.yml) into
// apps/web/dist-site: the app and its worker only, without the test pages or source maps.
//   node apps/web/site.mjs
// Every address in the page is relative, so the folder works from any path on any host.
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "dist-site");
rmSync(out, { recursive: true, force: true });
process.env.VINE_WEB_DIST = "dist-site";
process.env.VINE_WEB_ENTRIES = "app,worker";
await import("./build.mjs");
const TEST_PAGES = ["bench.html", "selftest.html", "chattest.html"];
for (const f of readdirSync(out, { recursive: true })) if (f.endsWith(".map") || TEST_PAGES.includes(f)) rmSync(join(out, f));
// Pages serves the files as they are, with no Jekyll pass over them.
writeFileSync(join(out, ".nojekyll"), "");
// So a search engine and a mistyped address get an answer of the app's own, not the host's generic page.
writeFileSync(join(out, "robots.txt"), "User-agent: *\nAllow: /\n");
writeFileSync(
  join(out, "404.html"),
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Page not found – Vine Context</title>
</head>
<body style="max-width:40rem;margin:4rem auto;padding:0 1.5rem;font-family:system-ui,sans-serif;line-height:1.6">
<h1>Page not found</h1>
<p>There is nothing at this address. Open the <a href="https://app.vine-context.org/">Vine Context app</a>, or read the <a href="https://github.com/vine-context/vine-context#readme">README on GitHub</a>.</p>
</body>
</html>
`,
);
console.log(`site: ${readdirSync(out, { recursive: true }).length} files in ${out}`);
