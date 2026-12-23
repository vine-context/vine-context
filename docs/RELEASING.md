# Versions and releases

For people working on Vine Context itself. Back to the [README](../README.md).

## Versions

- **A pull request never bumps the version.** If it changes anything that ships (`plugin/`, `src/`, `apps/` except `apps/web`, `models/`), it adds a notes file instead: `changes/<name>.md`, holding the `### Heading` and text for the changelog ([changes/README.md](../changes/README.md)). One file per pull request, so two never edit the same lines.
- **`npm run versions:check` enforces it.** CI fails a branch that changes shipped code without a notes file.
- **A note asks for a patch release** unless it starts with `bump: minor` or `bump: major` between two `---` lines. The bump is the largest any note asks for.
- **The bump is one commit** (`npm version`). The version moves everywhere (`package.json`, the lock file, both plugin manifests and the version the plugin passes to `vine mcp`). The notes become that version's dated section at the top of `CHANGELOG.md`, in file-name order, and the notes files are deleted.
- **Why it matters:** agents update an installed plugin only when its version changes.
- **Plugin and `vine` can differ.** They are installed separately. If their versions differ, the agent is told on its first tool call and `vine doctor` says which to update.
- **The sync protocol number** (the `v` in the handshake) is separate. It changes only when older machines could no longer sync.

## Releasing

1. A merged pull request brings notes files to `main`.
2. The *version* workflow makes the bump commit and pushes it to `main`, with the deploy key in the secret `RELEASE_DEPLOY_KEY`. (A push made with a run's own token starts no workflow, and the key must be in the bypass list of `main`'s ruleset.) Without the secret it changes nothing and says notes are waiting: make the bump by hand with `npm run release:bump` in a pull request.
3. The push starts the *release* workflow, because `package.json` changed and the version has no tag yet.

Nobody approves either run: the pull requests that added the notes are the approval, and the `npm` environment can be used only from `main`.

The release run, in an order that keeps a half-made release from being seen:

1. Runs the checks again.
2. Builds the standalone bundle for each platform, and installs it where there is no Node.
3. Attaches the bundles, `install.sh` and `install.ps1` to a draft GitHub release.
4. Publishes `vine-context` to npm.
5. Publishes the release, which makes the tag (`v1.2.3`) and moves *latest*, where the installer downloads from.
6. Installs both ways: from npm, and with the installer on a PATH with no Node. Once the release is public, a separate job runs `install.ps1` on Windows and reports if it fails there.

It stops, and says why, if the version is already tagged, isn't newer than npm's latest, has no changelog section, or notes files are still in `changes/`.

- **If GitHub has no machine free** (mostly a Mac), it cancels the job after about 15 minutes and the run fails. The *retry* workflow then runs those jobs again by itself, up to 40 attempts for a release and 10 for a pull request, unless another job failed for a reason of its own. It can't help in the merge queue, which drops the pull request at once, so there the Mac check runs on an Intel Mac, which GitHub has more of.
- **By hand:** on GitHub, *Actions*, *release*, *Run workflow*, on `main`. Tick *Dry run* to check, pack and bundle without publishing or tagging.
- **If a run is cut short,** run it again by hand: it carries on from what is already done.
- **No npm token is stored.** npm takes the publish through [trusted publishing](https://docs.npmjs.com/trusted-publishers): on npmjs.com each package names this repository, `release.yml` and the `npm` environment. Before publishing, and in a dry run on `main`, the run asks npm whether it trusts the workflow for every package, and stops with the names of any it refuses. A dry run on `main` is how to test all six.

## The embedder packages

- **They have their own version,** the one pinned in `optionalDependencies`. `npm version` leaves it alone; `npm run pack:embedder` stamps the package with it.
- **To release a new embedder,** change the five pins and run `npm install`, in a pull request. The next release builds and publishes the packages npm lacks, before `vine-context`, and tags the commit `embedder-v1.2.3`.
- **Afterwards, merge the lock file.** npm lacked the new packages when the pins moved, so `package-lock.json` can't name them until the release has published them. The release pushes a branch that adds them, `release/lock-embedder-1.2.3`, and its summary links to the pull request to open. Merge it first: `npm ci` fails until then. If there is no such branch, make the change by hand: `npx npm@11.21.3 install --package-lock-only`.
- **`npm run versions:check` also fails** if what the embedder is built from (`native/embedder`, `scripts/build-embedder.mjs`, `scripts/pack-embedder.mjs`) changed since that tag while a pin keeps its version.
- **In a release,** a package npm already has only gets a warning. In a dry run it fails.
