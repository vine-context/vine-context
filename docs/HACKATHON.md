# Vine Context and the Relate by Neo4j Hackathon

**Vine Context**

Vine Context was built for the [Relate by Neo4j Hackathon](https://relate.devpost.com/) (theme: *Context, Connected*). This page says where to start, what the project offers, how it uses Relate, and what was built during the contest.

**Result:** 1st place out of 762 entries, announced on 17 Dec 2026 ([Devpost entry](https://devpost.com/software/vine-context)).

Back to the [README](../README.md).

## Where to start

1. **Set it up.** One command, and an AI agent that can start a local MCP server. It installs the `vine` command, adds the plugin to Claude Code and Codex, prints the lines to paste for any other agent, and checks the machine and its network. The commands for macOS, Linux and Windows are in the [README's quick start](../README.md#quick-start).
2. **Start a group.** Vine is for a group, so it shows best with two or more people, each on their own machine with their own agent. One person starts a context and invites the others, and what anyone records reaches everyone ([README](../README.md#start-a-group), with things to try together).
3. **Or look first, with no agent.** `npx vine-context demo` (or `vine demo` after the installer) replays an example between four members in one process, and shows it in your browser. With Node 20 or later it needs nothing installed, and it touches nothing of yours ([README](../README.md#look-first-with-no-agent)).
4. **Open the Relate store yourself.** It is a directory store that ships in the package and the repo, at [`examples/data/graphs/vine-entry`](../examples/data/graphs/vine-entry). Install [Relate's CLI](https://relatedb.ai/docs/get-started/install/) first (`curl -sSfL https://relatedb.ai/install.sh | bash`). Then `npx vine-context example /tmp/vine-entry` copies the store out, and `relate -d /tmp/vine-entry` opens the copy. [Ten queries to try](RELATE.md#explore-the-example-store), from *where did the team disagree?* to *what does the last decision rest on, and does it all still stand?*
5. **See what was measured:** [MEASURED.md](MEASURED.md) has two measurements you can rerun, and what they don't show.
6. **Read how Relate is used:** [README](../README.md#how-it-uses-relate) for the short form, [RELATE.md](RELATE.md) for each feature and its Cypher. The README also says [why Relate rather than Neo4j server](../README.md#why-relate-rather-than-neo4j-server).
7. **Watch the demo video:** two minutes, on [YouTube](https://youtu.be/q9FNN1g79Eg) or at [vine-context.org](https://vine-context.org/#video).

## The idea in one paragraph

Relate gives one agent a connected memory. Vine Context gives a team of agents the same one. Each person's agent keeps a full Relate graph of the team's claims and questions on its own machine, and the machines keep each other in step peer to peer, with no server. Because the graph records how statements relate (`SUPPORTS`, `CONTRADICTS`, `REPLACES`, `ANSWERS`) and when each was recorded, an agent can say what the team believes, where it disagrees and what is still open, now or as of any past moment, by following relationships instead of guessing.

## What it offers

Under the five headings the hackathon's [rules](https://relate.devpost.com/rules) use, and where to see each.

### Relate and connected context

The relationships do the answering: what the team believes (`REPLACES`), where it disagrees (`CONTRADICTS`), what is still open (`ANSWERS`), and what a decision rests on (`SUPPORTS`, any number of steps back). Each is a traversal, and each can be asked as of any past moment ([the table in the README](../README.md#use-case)).

The last one is the reason for a graph. In the example, the decision to make the team's own build the example story is still current, but of the six things it rests on, one has been replaced and one is contradicted by a claim nobody has settled. No single statement says so: only the paths do ([the query](RELATE.md#explore-the-example-store), or the `basis` tool).

Search is hybrid: Relate's own vector and full-text indexes, merged with weighted reciprocal rank fusion (`USING WRRF`). A small cross-encoder (`ms-marco-TinyBERT-L-2-v2`, about 5 MB, run on the member's machine) then reranks the first twenty results, for agents and in the browser app alike. On the project's own context it put the right claim first 14 times out of 20, against 10 without it, measured in the browser app ([the measurement](../apps/web/README.md#the-chat-model-and-the-reranker-measured)); a second set of 16 questions through the agent tools gave 14 against 12. The browser app does the merge in JavaScript, because Relate's WASM build has no hybrid search yet. [RELATE.md](RELATE.md) lists each feature used, with its Cypher.

### Functionality and completeness

It works end to end: create, invite, join, record, link, search, sync, undo, withdraw, roles and removal. `vine demo` runs it between four members in one process, one of them offline for part of it. Over 300 automated tests run in CI on Linux, macOS and Windows (`npm run check`). Two measurements back it up ([MEASURED.md](MEASURED.md)), and what has not been tested is under [Limits](HOW-IT-WORKS.md#limits).

It was used to build itself. By 7 Dec 2026 the project's own context held more than 200 claims and 9 questions, recorded by the author's agents as the work went on. The example story is drawn from those real decisions, changes of mind and breakages.

### Usefulness

Each person's agent sessions are a silo: findings get repeated, contradictions go unnoticed, and nobody can say later what the team believed when it made a call ([use case](../README.md#use-case)). A shared graph fixes that for any small group working on one problem, and each agent is told what a sync means for its person.

By default nothing the team writes goes to a service that stores or searches it: each copy is on its member's machine, and search runs there. [Who can read it](../README.md#who-can-read-it) says what each party sees.

Links, joins and changes are also protected against a future quantum computer. Links and joins use hybrid post-quantum key exchange (ML-KEM-1024 alongside the classical X25519), and every change carries an ML-DSA-87 signature beside its Ed25519 one. Both layers are used together, so the protection is at least as strong as the classical one alone, and should still hold if a quantum computer can one day break X25519 and Ed25519 ([what this covers, and what it doesn't](HOW-IT-WORKS.md#post-quantum-signatures)).

It works outside software too. A workplace end-of-year event was organised through it, without anyone meeting in person or passing round a shared doc.

It is open source under the Apache-2.0 licence and published on [npm](https://www.npmjs.com/package/vine-context), so anyone anywhere can install it for free with one command (`npx vine-context demo` to try it).

### Documentation and reproducibility

One page per audience: the [README](../README.md) to get started, the [guide](GUIDE.md) for day-to-day use, [RELATE.md](RELATE.md) for the graph and its queries, and [HOW-IT-WORKS.md](HOW-IT-WORKS.md) for the design. Every query in the docs runs as written against the store in the repo.

### Creativity

An embedded database is one process on one machine. Vine Context keeps it that way and still gives a team one graph: every member has their own embedded Relate store, built from the same log of signed changes, so every copy is the same graph with no server between them ([how it works](HOW-IT-WORKS.md), [the design](REPLICATION.md)).

## What agents get

- **Tools, not a query language.** The model defines its MCP tools, each a fixed query with a row limit, beside a few for contexts, sharing and views. Agents never write Cypher, so they can't corrupt a graph that other people rely on ([tools](../models/temporal-claims/tools.yaml)).
- **Guidance on writing for others:** search before adding, link instead of duplicating, flag a contradiction but never decide who is right ([instructions](../models/temporal-claims/instructions.md)).
- **Skills and a command.** A plugin for Claude Code and Codex with two skills and `/vine-context:join` ([plugin](../plugin)).
- **A briefing on joining,** so a new member's agent starts with the open questions, the conflicts and the latest.
- **A digest after every sync,** which tells each agent what others' changes mean for its person: your claim was replaced, your question was answered, a new conflict appeared.
- **Many agents, one graph.** Several sessions on one machine share one host, and every applied change is one Relate transaction. Across machines, changes merge without overwriting each other.
- **Views in the chat.** Four MCP Apps views, and in Claude Code a live panel beside the chat. The views hand actions to the agent rather than writing to the graph themselves.

## Relate capabilities used

- Embedded use from Node (`@relate/relate`), in **directory mode**
- The WebAssembly build (`@relate/relate-wasm`) in the browser app, with a persistent store in the browser's private file storage (OPFS)
- Uniqueness constraints
- A vector index and a full-text index across two labels
- Hybrid retrieval: `SEARCH … COMBINE (VECTOR …, FULLTEXT …) USING WRRF` (the `hybrid-search` preview)
- Temporal values, `EXISTS {}` subqueries and pattern comprehensions
- Variable-length paths, with a time test on every relationship in the path
- Transactions: `begin`, `commit`, `rollback`
- The `relate` CLI, to inspect the sample store

## Third-party tools

[MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk), [MCP Apps (ext-apps)](https://github.com/modelcontextprotocol/ext-apps), [node-datachannel](https://github.com/murat-dogan/node-datachannel) (WebRTC), [nostr-tools](https://github.com/nbd-wtf/nostr-tools), [@noble/post-quantum](https://github.com/paulmillr/noble-post-quantum), [@noble/curves](https://github.com/paulmillr/noble-curves) and [@noble/hashes](https://github.com/paulmillr/noble-hashes) (cryptography), React, @squonkstack/ui, zod, yaml, esbuild, tsup, vitest. In the browser app: [`@relate/relate-wasm`](https://www.npmjs.com/package/@relate/relate-wasm), [WebLLM](https://github.com/mlc-ai/web-llm) (optional chat models on WebGPU) and [transformers.js](https://github.com/huggingface/transformers.js) (search embeddings and the reranker). Public Nostr relays and STUN servers carry connection handshakes only.

## AI tools

The code and documentation were written with the help of Claude Code (Anthropic's AI coding agent), directed and reviewed by the author. The product calls no AI service unless you choose one for search: by default, search embeddings come from a small open sentence model (bge-small) and results are reordered by a small open cross-encoder (ms-marco-TinyBERT), both run on the CPU and installed with vine, with a local hash of words as the fallback.

## What is new and what was reused

Everything in this repository was written during the contest period: the first commit is dated 15 Nov 2026.

It builds on the author's own earlier, private work in three ways:

- the idea of a Claims and Questions model, and notes on using Relate, came from an earlier proof of concept;
- some React components in [`apps/`](../apps) were adapted from the author's earlier UI work;
- the views in [`apps/`](../apps) are built on [@squonkstack/ui](https://ui.squonkstack.io), the author's own React component library, which predates the contest. It is used as a dependency from npm, unchanged.

Work done during the contest: the embedded Relate graph and its model, the change log and replication, the peer-to-peer mesh and join codes, membership and roles, the MCP server and tools, the MCP Apps views, the Claude Code and Codex plugin, the example store and the tests.

## Submission checklist

- [x] Repository is public
- [x] `vine-context` is published to npm
- [x] GitHub topics `relate` and `relate-neo4j-hackathon`
- [x] Open-source licence (Apache-2.0)
- [x] README with setup instructions anyone can follow
- [x] A persistent Relate store in the repo
- [x] Demo video, two minutes at most, viewable without a login: [youtu.be/q9FNN1g79Eg](https://youtu.be/q9FNN1g79Eg)
- [x] Devpost entry, submitted before Fri 11 Dec 2026, 6:00 PM PST: [devpost.com/software/vine-context](https://devpost.com/software/vine-context)
