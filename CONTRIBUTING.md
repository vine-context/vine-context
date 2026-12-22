# Contributing to Vine Context

Thanks for helping. Bug reports, ideas and pull requests are all welcome. For anything bigger than a small fix, open an issue first so we can agree on the shape before you write it.

## Build and test

Building and testing need Node 22.18 or later (tsup and Vitest ask for it), though an installed vine runs on Node 20. Nothing is compiled: Relate's native library comes as a prebuilt package, and WebRTC (werift) is plain TypeScript.

```bash
npm ci
npm run check      # typecheck, tests and build: run this before you open a PR
```

Useful while you work:

- `npm test` runs the tests (Vitest); `npx vitest run test/cli.test.ts` runs one file.
- `node dist/cli.js <command>` runs the vine you just built, for example `node dist/cli.js demo`.
- `npm run test:turn` runs the TURN tests against a local coturn in Docker.
- `VINE_DATA_DIR=<folder>` keeps a test run away from your own contexts.

## The browser app (`apps/web`)

The browser app at app.vine-context.org lives in `apps/web` and has its own dependencies:

```bash
npm ci --prefix apps/web
npx tsc -p apps/web
node apps/web/build.mjs && node apps/web/serve.mjs   # http://localhost:4173
```

It is published from `main` by the *web* workflow, and isn't part of the npm release, so a change only to `apps/web` needs no notes file.

## Notes files and releases

A pull request never changes the version. If it changes shipped code (`plugin/`, `src/`, `apps/` except `apps/web`, or `models/`), add one notes file under `changes/`, named after the change, with a `### Heading` and a few lines for the changelog. Add `bump: minor` front matter for a new feature. [`changes/README.md`](changes/README.md) has the details, and `npm run versions:check` checks it.

When the pull request merges, the notes become the next release: the version bump, the changelog and the npm publish all happen in CI ([docs/RELEASING.md](docs/RELEASING.md)).

## Reporting a problem

Open an issue with what happened, your `vine --version`, operating system and agent, and the output of `vine doctor`. For a connection problem, say what network each member is on (home, office, VPN, phone hotspot) and paste `vine status`. Take out join codes before you post.

## Pull requests

- Keep each pull request to one change, with tests for what it fixes or adds.
- Write commit messages and pull request titles as [Conventional Commits](https://www.conventionalcommits.org/): `fix: ...`, `feat: ...`, `docs: ...`, `chore: ...`, `test: ...`, `refactor: ...`.
- For a change you can see (the panel, the explorer, the browser app), add before and after screenshots, at desktop and phone widths where it matters.
- Write user-facing text in plain words: what happened and what to do next.
- CI runs `npm run check` on Linux, macOS and Windows, builds the bundles, and builds the browser app.

## Where things are

- [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md): how contexts, changes, links and recall fit together.
- [docs/GUIDE.md](docs/GUIDE.md): every command and setting, from a user's side.
- [docs/REPLICATION.md](docs/REPLICATION.md): how changes travel between members.

## Security

Please don't report a vulnerability in a public issue. See [SECURITY.md](SECURITY.md).
