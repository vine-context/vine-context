<h1 align="center"><img src="docs/images/vine-context-logo.svg" alt="Vine Context" width="460"></h1>

<p align="center"><a href="https://github.com/vine-context/vine-context/actions/workflows/ci.yml"><img src="https://github.com/vine-context/vine-context/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a></p>

<p align="center">🏆 <b>1st place, <a href="https://relate.devpost.com/">Relate by Neo4j Hackathon 2026</a></b>, out of 762 entries (<a href="https://devpost.com/software/vine-context">the entry on Devpost</a>)</p>

<p align="center"><a href="https://vine-context.org/"><b>vine-context.org</b></a>: what it is and how it works &nbsp;·&nbsp; <a href="https://app.vine-context.org/"><b>app.vine-context.org</b></a>: try it in a browser tab, with nothing to install</p>

<p align="center"><a href="https://youtu.be/q9FNN1g79Eg"><img src="docs/images/demo-video.jpg" alt="Watch Vine Context in two minutes: a demo video with Claude Code, Codex and Relate" width="720"></a></p>

**Vine Context.** One [Relate](https://relatedb.ai/) context graph of claims and questions for a team and their AI agents, kept in step between everyone's machines, peer to peer, with no server: everyone holds a full copy on their own machine, and [no third party stores or reads it](#who-can-read-it).

**Try it in three steps:** (1) `npx vine-context demo` (2) install the Relate CLI with `curl -sSfL https://relatedb.ai/install.sh | bash` (3) `npx vine-context example /tmp/vine-entry` and the query in [Where the data lives](#where-the-data-lives). Or open the browser app, with nothing to install: [app.vine-context.org](https://app.vine-context.org/).

**Measured:** in 100 runs of five members coming and going, with 11,954 changes (5,741 of them written offline), all five copies of the graph ended identical every time. And of 18 questions a teammate would ask about the example story, the best any one member can answer from their own notes is 8, while the shared graph answers all 18 ([what was measured](#what-was-measured)).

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

Or anywhere with Node 20 or later (`@latest`, because npx otherwise runs an older vine-context already installed on the machine):

```bash
npx vine-context@latest setup
```

All of them run the same setup. It asks before it changes anything, shows what it is doing, and ends on what to do next.

**2. Restart your agent.** Claude Code and Codex now have the plugin. For any other agent, `vine setup --agent other` prints the lines to paste into its MCP settings. The first time your agent starts Vine, its panel opens in your browser, so you can see what it keeps.

**3. Start a context.** Tell your agent *"start a context called team-dinner"*. It saves all claims and questions from the chat, unless you ask for it to be kept to one topic.

**4. Invite someone.** Tell your agent *"invite [their name]"* and send them the line it gives you. They paste it into their own agent, and from then on what either of you records reaches the other: [Start a group](#start-a-group).

**Or look first, with no agent:** `npx vine-context demo` replays an example in your browser and touches nothing of yours ([more](#look-first-with-no-agent)).

![The graph explorer on the example graph](docs/images/explorer.jpg)

![The Conflicts view: two claims that can't both be true, side by side](docs/images/conflicts.jpg)

| If you want to… | Go to |
|---|---|
| Install it | [Quick start](#quick-start), then [Set it up](#setup-and-run) |
| Try it with other people | [Start a group](#start-a-group) |
| See an example first | [Look first, with no agent](#look-first-with-no-agent) |
| See how Relate is used | [How it uses Relate](#how-it-uses-relate), then [docs/RELATE.md](docs/RELATE.md) |
| Query the example store | [Where the data lives](#where-the-data-lives) |

Everything else is under [More documentation](#more-documentation).

## Use case

When a few people work on the same thing with their own AI agents, each agent learns things the others never see. Findings get repeated. Contradictions go unnoticed: one person is sure a failed payment has blocked CI, while another has found it was a spending limit. A decision outlives the reason it was made, and a week later nobody can say what the team believed when it made a call.

The example in this repo is such a team: four people building this project for the hackathon, from 15 to 25 Nov 2026. The decisions, the changes of mind and the things that broke are the ones this project really went through. The cast is made up: Craig, Craigslist, Craigosaurus Rex and Craiginator are all the one Craig who built it with his agents.

There is also a worked example from somebody else's incident: the GitLab.com database outage of 31 Jan 2017, written down as 32 claims from GitLab's two public posts. We wrote the claims and links by hand, so it shows how the model holds a real incident, not a result ([docs/REAL-CASE.md](docs/REAL-CASE.md)).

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

**Who it's for:** a group working on the same thing, each with their own AI agent: an incident, a hackathon entry, an event to organise. In testing, one context held 10, 20, 30, 40 and 51 members, with every write reaching every copy ([what was measured](docs/MEASURED.md#how-many-members-can-share-one-context)).

## How it uses Relate

- **Mode: directory.** Each context is one Relate directory store, embedded in a Node process with [`@relate/relate`](https://github.com/relatedb/relate). In the browser app, the same model runs on Relate's WebAssembly build. Nothing is deployed.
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
- **The search indexes are in the library.** Relate has a vector index and a full-text index of its own, so hybrid search runs on the member's machine, with no search service. A small cross-encoder, also on that machine, then reorders the first twenty results. Hybrid search is a preview feature in Relate, which vine turns on when it loads the library ([`src/core/relate.ts`](src/core/relate.ts)).

**Where a Neo4j server would fit better.** Relate holds the whole graph in memory, and its documentation points to a client/server or clustered database when many processes must write to one store or the data outgrows one machine. A context is small ([Limits](#limits)), and Vine's sharing happens above the database, so neither applies.

## Setup and run

You need an AI agent that can start a local MCP server. The [Quick start](#quick-start) commands install Vine, and all of them run the same `vine setup`:

- **The installer, on macOS and Linux (arm64 and x64),** downloads the bundle for your platform from the latest GitHub release: about 87 to 97 MB depending on the platform, 235 MB unpacked, with its own Node. It checks the sha256, unpacks it to `~/.local/share/vine-context`, links `~/.local/bin/vine` to it and runs `vine setup`. If `~/.local/bin` is not on your PATH, it prints the line to add. [`scripts/install.sh`](scripts/install.sh)
- **The installer, on Windows x64** (Windows PowerShell 5.1 or PowerShell 7), does the same with a zip. It unpacks it to `%LOCALAPPDATA%\vine-context` and adds its `bin` folder to your user PATH, with no administrator rights. [`scripts/install.ps1`](scripts/install.ps1)
- **`npx vine-context setup`** works on any platform with Node 20 or later.

Run any of them again to update. Nothing is compiled: the native part (Relate) ships prebuilt, and WebRTC ([werift](https://github.com/shinyoshiaki/werift-webrtc)) is plain TypeScript. Tested on macOS arm64 and, in CI, on Linux x64, macOS and Windows x64. git is needed only to clone the repo.

### What setup does

Setup looks at what is already there, asks before it changes anything, and then only does what is missing.

1. **It looks** for the `vine` command, and for Claude Code and Codex.
2. **It asks** for the name other members will see, and whether to go ahead. Choose *Show me the commands first* to see exactly what it would run. On a Mac it also offers to keep your contexts syncing after a restart.
3. **It sets up** what is missing: the `vine` command, and the plugin for each agent it found.
4. **It checks** this computer (the `vine doctor` checks), and whether your network allows direct connections. If it might not, setup gives you the command that adds a TURN server (a relay for when two machines can't connect directly).

It ends on what to do next. If it finds neither Claude Code nor Codex, it also prints the settings to paste into your own agent; `vine setup --agent other` prints them any time. Ctrl-C stops it at any point, and it says what was already done.

It draws to suit your terminal: colour and spinners where they work, and plain lines in a pipe, in CI, or with `NO_COLOR` (no colour) or `ACCESSIBLE=1` (plain lines, for a screen reader).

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
| Cursor, VS Code with Copilot, Gemini CLI, GitHub Copilot CLI, Grok CLI, Claude Desktop, Windsurf, Zed, opencode | Run `npx vine-context setup`, then add `vine mcp` to the agent as a local MCP server. With no Claude Code or Codex on the machine, setup prints the lines (`vine setup --agent other` always does), and [the guide](docs/GUIDE.md#other-mcp-agents) has them for each agent |
| ChatGPT, and other assistants that only reach remote MCP servers; phones | These can't connect yet. [Look first, with no agent](#look-first-with-no-agent) still works |

Vine is tested with Claude Code and Codex. The lines for the others follow each agent's own documentation.

## Start a group

Vine is for a group, so it shows best with two or more people, each on their own machine with their own agent. Everyone [sets it up](#setup-and-run) first. Then:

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

**If two machines don't connect,** run `vine doctor` on each. Most home, office and café networks connect directly. Some corporate networks, guest Wi-Fi and phone hotspots need a TURN server (a relay that passes the traffic on when a direct connection is impossible), which `vine setup` offers to set up: [do I need a TURN server?](docs/GUIDE.md#do-i-need-a-turn-server) If a join gets no answer, see [if a join fails](docs/GUIDE.md#if-a-join-fails).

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

## Try it in a browser tab

**[app.vine-context.org](https://app.vine-context.org/)** runs the whole thing in your browser: no install, no account, no server. Each context is a Relate store inside the page, built from Relate's **WebAssembly** build (`@relate/relate-wasm`) and kept in the browser's private file storage. "Explore the demo" opens the example graph with nothing downloaded. On the graph's page, "Show the Cypher" puts four questions to that store (what the group believes, where it disagrees, what is still open, what a decision rests on) and shows the Cypher Relate ran for each beside the rows it returned. "Start fresh" lets you start a context, or join one from a code, and peers connect over WebRTC just as the command-line version does.

Differences from the command-line version: the WASM build has no transactions or hybrid search yet, so the app does those two things in JavaScript; chat needs a key or a WebGPU model (see [AI tools](docs/HACKATHON.md#ai-tools)).

## Where the data lives

**The example store is in this repo**, at [`examples/data/graphs/vine-entry`](examples/data/graphs/vine-entry). It is an ordinary Relate directory store, so [Relate's CLI](https://relatedb.ai/docs/get-started/install/) opens it. Work on a copy, because Relate rewrites a store's files when it opens one. This makes the copy, from the npm package or from a clone:

```bash
# one-time: the Relate CLI (macOS/Linux; Windows: irm https://relatedb.ai/install.ps1 | iex)
curl -sSfL https://relatedb.ai/install.sh | bash
```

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
| Do copies end up the same when members come and go, and write while apart? | In 100 runs of five members, with 11,954 changes (5,741 written offline) and 1,864 comings and goings, all five copies ended identical every time. They agreed a median of 2.9 seconds after everyone was back |
| How much of the example story can one person answer alone? | Of 18 questions a teammate would ask, the best any one of the four can answer from their own notes is 8, and between them they hold 8 answers that are out of date. The shared graph answers all 18 |
| How many members can share one context? | Contexts of 10, 20, 30, 40 and 51 members were run on one server, over real WebRTC links and the public relays. Everyone joined and every write reached every copy. One write reached all the others in a median of 49 to 166 ms. 51 is where the test stopped |

The first two can be rerun from a clone (`npm run bench:churn`, `npm run bench:recall`); the third needs a server. [docs/MEASURED.md](docs/MEASURED.md) says how each was done and what it does not show.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/how-it-works-dark.png">
  <img src="docs/images/how-it-works-light.png" alt="Three members' machines, each with an agent, vine mcp and a host holding the change log and Relate store. The machines swap missing changes over WebRTC, and public Nostr relays carry only sealed handshakes." width="784">
</picture>

- **Every member has a full copy:** a log of signed changes and the Relate store built from it. Reads and writes always work, offline too.
- **A write is a signed change.** It is checked, applied locally, held for 10 seconds so *Undo* can truly remove it, then signed with the author's key and sent.
- **Machines swap what each is missing** over WebRTC. Changes are forwarded, so members who are never online together still get each other's writes.
- **Agents are told what a sync means for their person:** your claim was replaced, your question was answered, a new conflict appeared.
- **Agents are told without asking.** In Claude Code and Codex the plugin's hooks pass this news to the agent beside each prompt, so it can relay what matters as you work (`VINE_HOOKS=quiet` or `off` turns it down; Codex asks you to trust the hooks once, with `/hooks`). Other agents get it with their next vine tool result.

The full account is in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md), and the design reasoning in [docs/REPLICATION.md](docs/REPLICATION.md).

## Who can read it

Most shared memory for agents keeps a team's notes on somebody's server, which has to read them to search them. Vine has no such server.

| Who | What they can read |
|---|---|
| Members of the context | Everything. Each holds a full copy on their own disk, where it is not encrypted |
| Someone who could forge a member's Ed25519 signature with a quantum computer | Nothing more, and they can't write as that member: every change is also signed with ML-DSA-87, and the graph holds each member to their key ([what this covers](docs/HOW-IT-WORKS.md#post-quantum-signatures)) |
| The Nostr relays that help machines find each other | Nothing: they carry sealed handshakes (AES-256-GCM, with a key made from the group's secret). They can see when one was sent, and the IP address of each machine connected to them, including which addresses share a context's room (not which context it is). Once linked, all but two members leave them ([how](docs/HOW-IT-WORKS.md#the-mesh)) |
| A TURN server, when two machines can't link directly | Nothing: it passes on traffic that WebRTC has already encrypted (DTLS), and inside that, vine seals every frame again with keys from a post-quantum key exchange (X25519 + ML-KEM-1024, AES-256-GCM), so a recording stays unreadable even to a future quantum computer |
| npm's registry, or GitHub if you used the installer | Nothing of yours. Once a day vine asks it for vine-context's latest version number, to say when an update is out. `VINE_NO_UPDATE_CHECK=1` turns that off |
| A search service | None by default: search runs on your machine. If you choose an embedding service (`vine embedder`), it sees the text of your claims and questions |
| Your AI provider | Whatever your agent reads from the graph, as with anything else in a chat |

So a team that can't put its notes into someone else's service can still share them. Three things Vine does not do:

- It doesn't hide the graph from your AI provider. An agent that uses a claim sends it to its model.
- It can't take back the copy held by someone you remove.
- It doesn't hide members from each other on the network: machines that link directly see each other's IP addresses.

## Limits

- **Search matches meaning with a small model that installs with vine,** on the CPU, offline. Its packages are built and tested in CI for macOS (arm64, x64), Linux (x64, arm64) and Windows x64; anywhere else, or where it doesn't run, search matches words and word fragments instead, and `vine doctor` says which is in use.
- **Strict networks need a TURN server, on your own account.** Vine ships no shared TURN server or key. `vine setup` sets up Cloudflare's on your own Cloudflare account in a few steps (free up to 1,000 GB a month, far more than Vine uses), or you can use one you run. Only one machine in a pair needs one ([do I need a TURN server?](docs/GUIDE.md#do-i-need-a-turn-server)). Replication has been tested between processes on one machine and over real public relays.
- **Removing someone can't recall the copy they already have.**
- **Clocks are assumed correct.**
- **A new member downloads the whole log.** In testing, joining a context of 1,000 claims took 17.6 s, and joining one of 2,000 failed at the 30-second join timeout.
- **Desktop only for now:** phones, and assistants that only reach remote MCP servers, can't connect yet.

Each is explained in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md#limits).

## Roadmap

**Custom graph shapes.** Planned, and not in a release yet.

Today every context has one shape, Claims and Questions, defined by the configuration in [`models/temporal-claims`](models/temporal-claims). The plan is to let a group describe its own shape the same way and share it as it shares a context now: peer to peer, signed, a full copy for every member.

- **Your own nodes and relationships.** A shape names the kinds of thing a context holds, such as tasks, decisions, risks or customers, and how they link.
- **Meaning in plain language.** Every node, property and relationship carries a description in ordinary words. Agents read it to know what belongs where and what a link means, so a new shape needs no code.
- **Roles and permissions in configuration.** The same file says what each role may do, such as admin, edit and read, for each kind of node and relationship. Every member's copy checks each signed change against it, so the rules hold with no server to enforce them.
- **Changed in place, not built up.** Claims and Questions only grows: nothing is edited, and a newer claim replaces an older one. A custom shape holds records that are updated where they are, such as a task's status or its owner. Each update is still a signed change that syncs to everyone.

A sketch of the idea, not a final format. It follows [`model.yaml`](models/temporal-claims/model.yaml), with permissions added:

```yaml
name: project-tracker
title: Project tracker
description: >-
  The work a team has on, who owns each piece and what blocks it.

nodes:
  Task:
    description: >-
      One piece of work with an owner and a status. Update it as the
      work moves; don't add a second task for the same work.
    properties:
      title:  { type: string, required: true }
      status: { type: string, description: todo, doing or done }
      owner:  { type: string, description: Who is doing it }

relationships:
  BLOCKS:
    description: The first task has to finish before the second can start.
    from: [Task]
    to: [Task]

permissions:
  Task:   { create: edit, update: edit, delete: admin }
  BLOCKS: { create: edit, delete: edit }
```

## More documentation

| Document | What it covers |
|---|---|
| [CONTRIBUTING.md](CONTRIBUTING.md) | Building, testing, notes files and what a pull request needs |
| [docs/GUIDE.md](docs/GUIDE.md) | Day-to-day use: the plugin, sharing, join codes, a chat's contexts, question threads, undo, staying in sync |
| [docs/RELATE.md](docs/RELATE.md) | The graph model, each Relate feature and where it is used, and queries to run on the example store |
| [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md) | Hosts, signed changes, the mesh, join codes, files on disk, limits |
| [docs/REPLICATION.md](docs/REPLICATION.md) | The replication design and the decisions behind it |
| [docs/MEASURED.md](docs/MEASURED.md) | Three measurements, how they were run, and what they don't show |
| [docs/REAL-CASE.md](docs/REAL-CASE.md) | A worked example from a real incident: the GitLab.com outage of 31 Jan 2017, written by hand from GitLab's public posts |
| [docs/RELEASING.md](docs/RELEASING.md) | Versions, notes files and how a release is published |
| [docs/HACKATHON.md](docs/HACKATHON.md) | Built for the Relate by Neo4j Hackathon, where it took 1st place: where to start, what it offers, what is new, the tools used |

## Built with

- [Relate](https://github.com/relatedb/relate) (Apache-2.0)
- [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) and [MCP Apps (ext-apps)](https://github.com/modelcontextprotocol/ext-apps)
- [werift](https://github.com/shinyoshiaki/werift-webrtc) (WebRTC, including TURN over TCP and TLS)
- [nostr-tools](https://github.com/nbd-wtf/nostr-tools) (event signing)
- [@noble/post-quantum](https://github.com/paulmillr/noble-post-quantum), [@noble/curves](https://github.com/paulmillr/noble-curves) and [@noble/hashes](https://github.com/paulmillr/noble-hashes) (hybrid post-quantum signatures and key exchange)
- React with the [@squonkstack/ui](https://ui.squonkstack.io) design system (MIT, from npm)
- zod, yaml, esbuild, tsup, vitest

Written with the help of AI coding assistants.

## Licence

[Apache-2.0](LICENSE). Relate is a Neo4j Labs project, also under Apache-2.0. This project is not affiliated with or endorsed by Neo4j.
