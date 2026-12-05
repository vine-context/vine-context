<h1 align="center"><img src="docs/images/vine-context-logo.svg" alt="Vine Context: Shared Graphs" width="460"></h1>

<p align="center"><a href="https://github.com/vine-context/vine-context/actions/workflows/ci.yml"><img src="https://github.com/vine-context/vine-context/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a></p>

<p align="center"><b>Shared Graphs</b></p>

<p align="center"><a href="https://vine-context.org/"><b>vine-context.org</b></a>: what it is and how it works &nbsp;·&nbsp; <a href="https://app.vine-context.org/"><b>app.vine-context.org</b></a>: try it in a browser tab, with nothing to install</p>

<p align="center"><a href="https://vine-context.org/#video"><img src="docs/images/demo-video.jpg" alt="Watch Vine Context in two minutes: a demo video with Claude Code, Codex and Neo4j Browser" width="720"></a></p>

**Vine Context – P2P Shared Context Graphs.** One [Relate](https://relatedb.ai/) context graph of claims and questions for a team and their AI agents, kept in step between everyone's machines, peer to peer, with no server: everyone holds a full copy on their own machine, and [no third party stores or reads it](#who-can-read-it).

## Quick start

You need an AI agent that can start a local MCP server, such as Claude Code, Codex, Cursor, VS Code with Copilot or Gemini CLI ([which agents](#which-agents-it-works-with)).

**1. Install.** On macOS or Linux, run the installer. It needs nothing else, because it brings its own Node:

```bash
curl -fsSL https://github.com/vine-context/vine-context/releases/latest/download/install.sh | sh
```

On Windows x64, in PowerShell:

```powershell
irm https://github.com/vine-context/vine-context/releases/latest/download/install.ps1 | iex
```

Or anywhere with Node 20 or later:

```bash
npx vine-context setup
```

All of them run the same setup. It goes through seven steps, says what it found at each one, and ends with a summary and what to do next.

**2. Restart your agent.** Claude Code and Codex now have the plugin. For any other agent, setup prints the lines to paste into its MCP settings. The first time your agent starts Vine, its panel opens in your browser, so you can see what it keeps.

**3. Start a context.** Tell your agent *"start a context called team-dinner"*. It saves all claims and questions from the chat, unless you ask for it to be kept to one topic.

**4. Invite someone.** Tell your agent *"invite [their name]"* and send them the line it gives you. They paste it into their own agent, and from then on what either of you records reaches the other: [Start a group](#start-a-group).

**Or look first, with no agent.** This replays an example between four members in one process and shows it in your browser. It touches nothing of yours. With Node 20 or later it needs nothing installed; after the installer, it is `vine demo`: [more](#look-first-with-no-agent).

```bash
npx vine-context demo
```

![The graph explorer on the example graph](docs/images/explorer.jpg)

<!-- Demo video: add the link here once it is recorded. -->

| If you want to… | Go to |
|---|---|
| Install it | [Quick start](#quick-start), then [Set it up](#set-it-up) |
| Try it with other people | [Start a group](#start-a-group) |
| See an example before setting anything up | [Look first, with no agent](#look-first-with-no-agent) |
| See what Relate does here | [How it uses Relate](#how-it-uses-relate), then [docs/RELATE.md](docs/RELATE.md) |
| Know why it uses Relate and not a Neo4j server | [Why Relate rather than Neo4j server](#why-relate-rather-than-neo4j-server) |
| Query the example graph yourself | [Where the data lives](#where-the-data-lives) |
| See what was measured | [What was measured](#what-was-measured), then [docs/MEASURED.md](docs/MEASURED.md) |
| Know who can read your team's graph | [Who can read it](#who-can-read-it) |
| Use it with your own team | [docs/GUIDE.md](docs/GUIDE.md) |
| Change a setting | [docs/GUIDE.md](docs/GUIDE.md#settings) |
| Understand the peer-to-peer design | [How it works](#how-it-works), then [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md) |
| Read about the hackathon it was built for | [docs/HACKATHON.md](docs/HACKATHON.md) |

## Use case

When a few people work on the same thing with their own AI agents, each agent learns things the others never see. Findings get repeated. Contradictions go unnoticed: one person is sure a failed payment has blocked CI, while another has found it was a spending limit. A decision outlives the reason it was made, and a week later nobody can say what the team believed when it made a call.

The example in this repo is such a team: four people building this project for the hackathon, from 15 to 25 Nov 2026. The decisions, the changes of mind and the things that broke are the ones this project really went through. The cast is made up: Craig, Craigslist, Craigosaurus Rex and Craiginator are all the one Craig who built it with his agents.

Vine Context gives the group one shared graph of **claims** and **questions**.

1. One person creates a context and sends each teammate a join code.
2. Each teammate pastes the code into their agent and gets a full copy of the graph on their own machine.
3. From then on every agent reads and writes its own copy, and the machines swap what each is missing whenever they are online.

It keeps working offline, and when the person who created it is away.

**The relationships are the point.** An agent with this graph doesn't guess what the team thinks: it follows the links.

| What the team asks | Relationships that answer it |
|---|---|
| What do we believe now, and what did we believe on Tuesday? | `REPLACES` between claims, read *as of* any moment |
| Where do we disagree? | `CONTRADICTS` between claims that are both still current |
| Which questions are still open? | `ANSWERS` from a current claim to a question |
| What does this rest on, and does that still stand? | `SUPPORTS` chains, followed back any number of steps, each link tested against `REPLACES` and `CONTRADICTS` |
| What has been said about an open question? | `REPLIES_TO` from the messages in its thread |

**Who it's for:** a small group (up to about 20 people) working on the same thing, each with their own AI agent: an incident, a research question, a design decision, a project.

## How it uses Relate

- **Mode: directory.** Each context is one Relate directory store, embedded in a Node process with [`@relate/relate`](https://github.com/relatedb/relate). Nothing is deployed.
- **Why this mode.** A shared context outlives every agent session and is written all day, so it needs a durable store with a write-ahead log. An in-memory graph would lose the team's knowledge when the process stops. A single file suits shipping a snapshot, not a store that many sessions write through one long-lived process. A directory can also be opened by anyone with Relate's own CLI.
- **What the graph models.** `Claim`, `Question` and `Reply` nodes, linked by `SUPPORTS`, `CONTRADICTS`, `REPLACES`, `ANSWERS`, `ABOUT` and `REPLIES_TO`. Every node and relationship records when it entered the graph and who recorded it, so any read can answer *as of* a past moment. Nothing is deleted.
- **Every member has their own Relate store.** Each one is built by applying the same log of signed changes, so the same changes give the same graph on every machine, whatever order they arrived in.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/graph-model-dark.png">
  <img src="docs/images/graph-model-light.png" alt="Claim, Question and Reply nodes linked by SUPPORTS, CONTRADICTS, REPLACES, ANSWERS, ABOUT and REPLIES_TO" width="784">
</picture>

The Relate features in use: an embedded directory store, uniqueness constraints, a vector index and a full-text index, hybrid search (`SEARCH … COMBINE (VECTOR …, FULLTEXT …)`), temporal values with `EXISTS {}` subqueries, pattern comprehensions, and transactions around every read and write. [docs/RELATE.md](docs/RELATE.md) shows where each one is used, with the Cypher.

## Why Relate rather than Neo4j server

Vine Context needs a graph database on every member's machine, not one database that everyone connects to. Relate is made for the first case and a Neo4j server for the second. Both are Neo4j's, and both run Cypher.

- **Relate runs inside the vine process.** It is a library: the host process opens a store with `Database.open(dir)` ([`src/core/graph.ts`](src/core/graph.ts)) and queries it in process. Neo4j is a server that drivers connect to over Bolt ([Relate's comparison](https://relatedb.ai/docs/reference/cypher/differences-from-neo4j)), and it needs a Java Virtual Machine installed before it will run ([Neo4j's requirements](https://neo4j.com/docs/operations-manual/current/installation/requirements/)). With Neo4j, either every member installs and runs a server, or the group shares one, and a shared server is what Vine is built to do without.
- **Relate installs with npm.** `@relate/relate` is an ordinary dependency, and its native library arrives as a prebuilt package for the platform (macOS, Linux, Windows), with no install script and nothing to compile. So `npx vine-context setup` installs the database along with everything else.
- **A Relate store is a folder of files.** A directory store is a write-ahead log and Parquet files. Each member has one per context on their own disk, in `graphs/<name>`, so reads and writes need no network. It is also why the example store can be committed to this repo and opened with Relate's CLI.
- **One writer per store is what Vine has anyway.** Relate allows one writing process per store, and its documentation says it fits a graph that belongs to one application or agent on one machine ([where Relate fits](https://relatedb.ai/docs/concepts/where-relate-fits)). That is each member's copy: one host process owns it, and the copies are kept the same by the log of signed changes, not by the database. What a Neo4j server adds (many clients writing to one database, clustering, graphs larger than memory) is not used here.
- **The search indexes are in the library.** Relate has a vector index and a full-text index of its own, so hybrid search runs on the member's machine, with no search service. Hybrid search is a preview feature in Relate 1.0, which vine turns on when it loads the library ([`src/core/relate.ts`](src/core/relate.ts)).

**Where a Neo4j server would fit better.** Relate holds the whole graph in memory, and its documentation points to a client/server or clustered database when many processes must write to one store or the data outgrows one machine. A context is small ([Limits](#limits)), and Vine's sharing happens above the database, so neither applies.

## Set it up

You need an AI agent that can start a local MCP server. There are two ways to install, the installer or npm, and both run the same `vine setup`.

**Without Node (macOS and Linux, arm64 and x64).** The installer downloads a bundle that carries its own Node, so the machine needs neither Node nor npm:

```bash
curl -fsSL https://github.com/vine-context/vine-context/releases/latest/download/install.sh | sh
```

It downloads the bundle for your platform from the latest GitHub release (about 85 MB, 235 MB unpacked), checks its sha256, unpacks it to `~/.local/share/vine-context`, links `~/.local/bin/vine` to it, and runs `vine setup`. Run it again to update. If `~/.local/bin` is not on your PATH, it prints the line to add. The script and its settings: [`scripts/install.sh`](scripts/install.sh).

**Without Node (Windows x64).** The same bundle as a zip, with an installer for PowerShell (Windows PowerShell 5.1 or PowerShell 7):

```powershell
irm https://github.com/vine-context/vine-context/releases/latest/download/install.ps1 | iex
```

It checks the zip's sha256, unpacks it to `%LOCALAPPDATA%\vine-context`, adds that folder's `bin` to your user PATH (no administrator rights), and runs `vine setup`. Terminals opened afterwards find `vine`. The bundle runs Node's own signed `node.exe` through a `vine.cmd` launcher. Run it again to update. The script and its settings: [`scripts/install.ps1`](scripts/install.ps1).

**With Node 20 or later (any platform).**

```bash
npx vine-context setup
```

git is needed only if you clone the repo. Tested on macOS arm64 and, in CI, on Linux x64, macOS and Windows x64. The native parts (Relate and node-datachannel) ship prebuilt binaries, so there is nothing to compile.

### What setup does

Setup has seven steps. Each one checks what is already there and only fixes what is missing, and every command is printed before it runs.

| Step | What it does |
|---|---|
| 1. The `vine` command | Installs it, if the installer hasn't already |
| 2. Your agents | Adds the plugin to Claude Code and Codex, if it finds them |
| 3. Your name | Confirms the name other members will see |
| 4. This machine | Runs the `vine doctor` checks, and lists only the ones that need a look |
| 5. Your network | Checks whether machines can connect to yours directly |
| 6. A TURN server | Offers to set one up, only if the network looks like it needs one |
| 7. Syncing after a restart | On macOS, offers to keep your contexts syncing after you log in |

It ends with three things: a summary of how the steps went, what to do next, and the lines to paste into any agent other than Claude Code and Codex.

Each result starts with a mark:

| Mark | Meaning |
|---|---|
| `✓` | Already fine, or set up just now |
| `→` | Would be done (with `--dry-run`) |
| `–` | Skipped |
| `!` | Works, but worth a look |
| `✗` | Failed: the line says what to do |

Then restart your agent, so it loads the plugin.

- **To repair or update a setup,** run it again.
- **To see what it would do without changing anything,** add `--dry-run`.
- **To take every default without being asked,** add `--yes`.

<details><summary>By hand</summary>

```bash
npm install -g vine-context
claude plugin marketplace add vine-context/vine-context
claude plugin install vine-context@vine-context
vine doctor
```

Codex and other agents: see [the guide](docs/GUIDE.md#install-by-hand).

</details>

<details><summary>From a clone of this repo (no npm registry needed)</summary>

```bash
git clone https://github.com/vine-context/vine-context.git
cd vine-context
npm ci
npm run build
npm link
vine setup
```

`npm link` puts this clone's `vine` command on your PATH. `npm run check` runs the typecheck, the tests and the build, as CI does.

</details>

### Which agents it works with

Any agent that can start a local MCP server. The members of a context don't need to use the same one.

| Your agent | What to do |
|---|---|
| Claude Code, Codex | `npx vine-context setup` installs the plugin: the MCP server, the skills and a join command, and in Claude Code a live panel beside the chat |
| Cursor, VS Code with Copilot, Gemini CLI, GitHub Copilot CLI, Grok CLI, Claude Desktop, Windsurf, Zed, opencode | Run `npx vine-context setup`, then add `vine mcp` to the agent as a local MCP server. Setup prints the lines, and [the guide](docs/GUIDE.md#other-mcp-agents) has them for each agent |
| ChatGPT, and other assistants that only reach remote MCP servers; phones | These can't connect yet. [Look first, with no agent](#look-first-with-no-agent) still works |

Vine is tested with Claude Code and Codex. The lines for the others follow each agent's own documentation.

## Start a group

Vine is for a group, so it shows best with two or more people, each on their own machine with their own agent. Everyone [sets it up](#set-it-up) first. Then:

1. **One person starts a context.** *"Start a context called team-dinner."* It saves all claims and questions from the chat. To keep it to one subject, say so: *"Start a context called team-dinner, only for planning Friday's dinner."*
2. **They invite each person.** *"Invite [their name] to this context."* The agent gives a line to send to that person privately: `/vine-context:join vine1_…`. A code is for one person, so ask for one each.
3. **Each person joins.** They paste the line into their own agent while the inviter's machine is online. (In an agent without the plugin, *"join this context: vine1_…"* does the same.) They get a full copy of the graph, and a briefing on what it holds. Everyone in the context is told who joined.
4. **Everyone uses it.** Whatever anyone records reaches the others the next time their machines are online together.

Things to try together:

| Try | Say to your agent |
|---|---|
| Record what you know | *"Record that the venue holds 40 people."* |
| Disagree | Someone else: *"Record that the venue only holds 25. It contradicts the claim that it holds 40."* Then anyone: *"Where do we disagree?"* |
| Change your mind | *"Replace my claim about the venue: it holds 30."* Then: *"What did we believe ten minutes ago?"* |
| Ask, and answer | *"Ask who is booking the venue."* Someone else: *"Answer that: I'm booking it."* Then: *"What questions are still open?"* |
| Work offline | Turn your Wi-Fi off, record something, and turn it back on. It reaches the others then |
| See the graph | *"Open the graph explorer."* It shows in the chat, or in your browser if your agent can't show it |

Any subject works where people know different things and may disagree: where to hold a team dinner, which library to pick, what goes into a release, why something broke.

**If two machines don't connect,** run `vine doctor` on each. Most home, office and café networks connect directly. Some corporate networks, guest Wi-Fi and phone hotspots need a TURN server, which `vine setup` offers to set up: [do I need a TURN server?](docs/GUIDE.md#do-i-need-a-turn-server)

The agent only gets the model's tools (`add_claim`, `ask_question`, `link`, `search`, `beliefs`, `conflicts`, `basis` and so on), never raw Cypher. Join codes, roles, undo and removing someone are covered in [the guide](docs/GUIDE.md).

## Look first, with no agent

```bash
npx vine-context demo
```

That needs Node 20 or later, and installs nothing. If you used the installer, which needs no Node, run `vine demo` instead.

Four hosts start in this process, one each for Craig, Craigslist, Craigosaurus Rex and Craiginator. Craig creates a context, the other three join it with codes, and they replay the building of this project, one step every few seconds. Every write is signed by its author's host, held for undo, then carried to the others over WebRTC, and the terminal says when each one arrives. Part way through, Craig goes offline, the other three carry on, and he catches up when he is back.

The browser page that opens is Craig's view:

1. **Contexts** shows the four members with their keys and roles on its *People* tab, and their live links on its *Settings* tab, under *Connection*.
2. **Explorer** fills in as the changes arrive. Once the story is over, drag the time slider back to replay it.
3. **Conflicts** shows two claims side by side while they contradict each other. The story ends with one still open.

`--pace 1` runs it faster, `--pace 0` all at once. [The guide](docs/GUIDE.md#the-example-story) says what to watch for in the story.

**To put your own agent into the example,** set it up first, then run `vine demo --join`. It meets the members through the public Nostr relays and prints a join line. Paste that into your agent: it joins as a fifth member with its own full copy, and what it records appears in the browser page a moment later. Then ask it *"What did the team believe on the Monday evening, before it changed its mind?"* or *"What does the decision to make this the example story rest on, and does it all still stand?"*

## Where the data lives

**The example store is in this repo**, at [`examples/data/graphs/vine-entry`](examples/data/graphs/vine-entry). It is an ordinary Relate directory store, so [Relate's CLI](https://relatedb.ai/docs/get-started/install/) opens it. Work on a copy, because Relate rewrites a store's files when it opens one. This makes the copy, from the npm package or from a clone:

```bash
npx vine-context example /tmp/vine-entry
```

```bash
relate -d /tmp/vine-entry --mode table "MATCH (a:Claim)-[:CONTRADICTS]->(b:Claim) RETURN a.recorded_by, a.text, b.recorded_by, b.text"
```

More queries to try, including *what did the team believe on the Monday evening, before it changed its mind?* and *what does the last decision rest on?*, are in [docs/RELATE.md](docs/RELATE.md#explore-the-example-store).

- The signed change log the store was built from: [`examples/data/hosts/vine-entry/changes.jsonl`](examples/data/hosts/vine-entry/changes.jsonl).
- The script that makes both: [`scripts/make-examples.ts`](scripts/make-examples.ts) (`npm run examples`).

**Your own contexts** live in `~/.local/share/vine-context/` (set `VINE_DATA_DIR` to move it): `graphs/<name>` is the Relate store, and `hosts/<name>/changes.jsonl` is its change log. [More detail](docs/HOW-IT-WORKS.md#files-on-your-machine).

## What was measured

| Question | Result |
|---|---|
| Do copies end up the same when members come and go, and write while apart? | In 100 runs of five members, with 11,941 changes (5,683 written offline) and 1,858 comings and goings, all five copies ended identical every time. They agreed a median of 1.8 seconds after everyone was back |
| How much of the example story can one person answer alone? | Of 18 questions a teammate would ask, the best any one of the four can answer from their own notes is 8, and between them they hold 8 answers that are out of date. The shared graph answers all 18 |

Both can be rerun (`npm run bench:churn`, `npm run bench:recall`). [docs/MEASURED.md](docs/MEASURED.md) says how each was done and what it does not show.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/how-it-works-dark.png">
  <img src="docs/images/how-it-works-light.png" alt="Three members' machines, each with an agent, vine mcp and a host holding the change log and Relate store. The machines swap missing changes over WebRTC, and public Nostr relays carry only sealed handshakes." width="784">
</picture>

- **Every member has a full copy:** a log of signed changes and the Relate store built from it. Reads and writes always work, offline too.
- **A write is a signed change.** It is checked, applied locally, held for 10 seconds so *Undo* can truly remove it, then signed with the author's key and sent.
- **Machines swap what each is missing** over WebRTC. Changes are forwarded, so members who are never online together still get each other's writes.
- **Agents are told what a sync means for their person:** your claim was replaced, your question was answered, a new conflict appeared.
- **Agents are told without asking.** In Claude Code and Codex the plugin's hooks run `vine hook`: at the start of a session it tells the agent what the chat's context is for, and beside each prompt it passes on what other members' changes meant, with their new questions and claims, so the agent can relay the important ones to you as you work, and a one-line reminder of where the chat records. Set `VINE_HOOKS=quiet` to drop the reminder, or `off` for none of it. Codex asks you to trust the hooks once (`/hooks`). Other agents get the same news in front of their next vine tool result.

The full account is in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md), and the design reasoning in [docs/REPLICATION.md](docs/REPLICATION.md).

## Who can read it

Most shared memory for agents keeps a team's notes on somebody's server, which has to read them to search them. Vine has no such server.

| Who | What they can read |
|---|---|
| Members of the context | Everything. Each holds a full copy on their own disk, where it is not encrypted |
| Someone who could forge a member's Ed25519 signature with a quantum computer | Nothing more, and they can't write as that member: every change is also signed with ML-DSA-87, and the graph holds each member to their key ([what this covers](docs/HOW-IT-WORKS.md#post-quantum-signatures)) |
| The Nostr relays that help machines find each other | Nothing: they carry sealed handshakes (AES-256-GCM, with a key made from the group's secret). They can see when one was sent |
| A TURN server, when two machines can't link directly | Nothing: it passes on traffic that WebRTC has already encrypted (DTLS), and inside that, vine seals every frame again with keys from a post-quantum key exchange (X25519 + ML-KEM-1024, AES-256-GCM), so a recording stays unreadable even to a future quantum computer |
| npm's registry, or GitHub if you used the installer | Nothing of yours. Once a day vine asks it for vine-context's latest version number, to say when an update is out. `VINE_NO_UPDATE_CHECK=1` turns that off |
| A search service | There isn't one. Search runs on your machine, and the vectors it uses are worked out there and never sent |
| Your AI provider | Whatever your agent reads from the graph, as with anything else in a chat |

So a team that can't put its notes into someone else's service can still share them. Three things Vine does not do:

- It doesn't hide the graph from your AI provider. An agent that uses a claim sends it to its model.
- It can't take back the copy held by someone you remove.
- It doesn't hide members from each other on the network: machines that link directly see each other's IP addresses.

## Limits

- **Search matches meaning with a small model that installs with vine,** on the CPU, offline. Its packages are built and tested in CI for macOS (arm64, x64), Linux (x64, arm64) and Windows x64; anywhere else, or where it doesn't run, search matches words and word fragments instead, and `vine doctor` says which is in use.
- **Strict networks need a TURN server, on your own account.** Vine ships no shared TURN server or key. `vine setup` sets up Cloudflare's on your own Cloudflare account in a few steps (free up to 1,000 GB a month, far more than Vine uses), or you can use one you run. Only one machine in a pair needs one ([do I need a TURN server?](docs/GUIDE.md#do-i-need-a-turn-server)). Replication has been tested between processes on one machine and over real public relays.
- **Removing someone can't recall the copy they already have.**
- **Clocks are assumed correct,** and a context is sized for about 20 members and 100,000 changes.
- **Desktop only for now:** phones, and assistants that only reach remote MCP servers, can't connect yet.

Each is explained in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md#limits).

## More documentation

| Document | What it covers |
|---|---|
| [docs/GUIDE.md](docs/GUIDE.md) | Day-to-day use: the plugin, sharing, join codes, a chat's contexts, question threads, undo, staying in sync |
| [docs/RELATE.md](docs/RELATE.md) | The graph model, each Relate feature and where it is used, and queries to run on the example store |
| [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md) | Hosts, signed changes, the mesh, join codes, files on disk, limits |
| [docs/REPLICATION.md](docs/REPLICATION.md) | The replication design and the decisions behind it |
| [docs/MEASURED.md](docs/MEASURED.md) | Two measurements, how to rerun them, and what they don't show |
| [docs/HACKATHON.md](docs/HACKATHON.md) | Built for the Relate by Neo4j Hackathon: where to start, what it offers, what is new, the tools used |

## Built with

- [Relate](https://github.com/relatedb/relate) (Apache-2.0)
- [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) and [MCP Apps (ext-apps)](https://github.com/modelcontextprotocol/ext-apps)
- [node-datachannel](https://github.com/murat-dogan/node-datachannel) (WebRTC)
- [nostr-tools](https://github.com/nbd-wtf/nostr-tools) (event signing)
- React with the [@squonkstack/ui](https://ui.squonkstack.io) design system (MIT, from npm)
- zod, yaml, esbuild, tsup, vitest

Written with the help of AI coding assistants.

## Licence

[Apache-2.0](LICENSE). Relate is a Neo4j Labs project, also under Apache-2.0. This project is not affiliated with or endorsed by Neo4j.
