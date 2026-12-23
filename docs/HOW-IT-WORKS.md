# How Vine Context works

The moving parts, in the order a change travels through them. The reasoning behind the design, and the alternatives not chosen, are in [REPLICATION.md](REPLICATION.md).

Back to the [README](../README.md).

## Contents

- [The picture](#the-picture)
- [Every member has a full copy](#every-member-has-a-full-copy)
- [A write is a signed change](#a-write-is-a-signed-change)
- [Applying changes in any order](#applying-changes-in-any-order)
- [Members and roles](#members-and-roles)
- [The mesh](#the-mesh)
- [Join codes](#join-codes)
- [What agents can do](#what-agents-can-do)
- [The views](#the-views)
- [Files on your machine](#files-on-your-machine)
- [Limits](#limits)

## The picture

```mermaid
flowchart LR
  subgraph alice["Alice's machine"]
    A1[Claude Code session] -- MCP --> S1[vine mcp]
    S1 -- local socket --> H1[(host: change log +<br/>Relate store)]
  end
  subgraph bob["Bob's machine"]
    B1[his agent] -- MCP --> S2[vine mcp]
    S2 -- local socket --> H2[(host: change log +<br/>Relate store)]
  end
  subgraph carol["Carol's machine"]
    C1[her agent] -- MCP --> S3[vine mcp]
    S3 -- local socket --> H3[(host: change log +<br/>Relate store)]
  end
  H1 <-- "WebRTC (DTLS): swap missing changes" --> H2
  H2 <--> H3
  H1 <--> H3
  N{{public Nostr relays:<br/>sealed handshakes only}} -.-> H1
  N -.-> H2
  N -.-> H3
```

There is no server that holds the graph. The only shared infrastructure is public: STUN, and Nostr relays that carry sealed handshakes so machines can find each other.

Apart from syncing, vine asks once a day for the latest version number, to say when an update is out. It sends nothing about you (`VINE_NO_UPDATE_CHECK=1` turns it off).

## Every member has a full copy

On each machine, one **host** process per context owns that member's copy: a log of signed changes, and the [Relate](RELATE.md) store built from it.

Agent sessions come and go. Each one starts `vine mcp`, which reaches the host over a local socket that only that user can open. Reads and writes always work, offline too.

## A write is a signed change

When an agent calls a write tool such as `add_claim`:

1. The change is checked against the local copy.
2. It is applied at once, so the agent sees it. A claim that repeats a current one is still recorded, and the result names the one it repeats.
3. It is held for 10 seconds. *Undo* in that time removes it without trace.
4. It is numbered, signed with the author's two keys (Ed25519 and ML-DSA-87), and sent.

Each author numbers their own changes 1, 2, 3. So "what I have" is one number per member, and catching up is sending what the other side lacks.

## Applying changes in any order

Applying a change is idempotent and order-independent:

- a link waits until both its ends have arrived;
- of two equal links or withdrawals, the earlier is kept;
- checks that depend on what one machine has seen run only when the change is made, not when it is replayed.

Every machine checks each change's signature and its author's role at that time. The result is that any two machines with the same changes hold the same graph, whatever order the changes arrived in.

### Post-quantum signatures

Each machine has two signing keys. The Ed25519 key is the member's identity. The ML-DSA-87 key (FIPS 204) signs beside it, so a signature holds unless both are broken: a quantum computer that could forge Ed25519 still couldn't sign as a member.

The graph records which ML-DSA key is a member's. A new graph names its creator's, and a join names the newcomer's, who signs the join with it. A member from before these keys registers theirs with a change signed by both keys, the first time their updated vine opens the context. From then on a change of theirs counts only with that key's signature. What decides is the change's number, not its date, so a forged change can't be dated back to before the key.

What this doesn't cover:

- A member whose vine hasn't been updated, or hasn't opened the context since, has no key recorded: their changes still rest on Ed25519 alone. `context_info` lists them under `post_quantum.without_key`.
- A registration by a member from before these keys rests on Ed25519 at the moment it is made. Someone who can forge that member's Ed25519 signature later can register a second key for them. That doesn't let them sign as the member (a change must carry every registered key's signature), but it stops the member's new changes counting until an admin removes them and adds them again. Keys set at creation or at a join can't be added to.
- The libraries are [@noble/post-quantum](https://github.com/paulmillr/noble-post-quantum) and [@noble/curves](https://github.com/paulmillr/noble-curves): pure JavaScript, not FIPS-validated modules.

## Members and roles

Membership lives in the same log: the creator, joins, role changes, renames and removals, each signed by an admin (a rename by the member).

A member is their machine's key. The name is a label and can change freely.

A membership change that arrives late makes a machine rebuild its store from the log, so all copies agree.

## The mesh

Members meet in a signalling room named and sealed with the group secret, then link to each other directly over WebRTC data channels (DTLS). A member holds up to 30 links; in a larger group, members forward changes to those they are not linked to. Each side proves the secret and signs with its key; the signature covers the connection's own DTLS fingerprints, so a proof can't be passed along by someone sitting between two members.

Inside each link the two sides also agree keys of their own, made to hold against a future quantum computer: a hybrid key exchange (X25519 and ML-KEM-1024), mixed with the group secret. Its public halves travel in the first two frames and are covered by the signatures and proofs above. Every frame after that is sealed with AES-256-GCM under those keys, one per direction, with a counter so frames can't be replayed or reordered. WebRTC's own DTLS still encrypts the channel, but the DTLS stacks in use today agree keys with elliptic curves only, so someone who records a link now could hope to open DTLS later; the sealed frames inside would still be unreadable. These are the CNSA 2.0 algorithm choices (ML-KEM-1024, AES-256, SHA-384): see [src/p2p/pq.ts](../src/p2p/pq.ts).

Once members are linked, two of them, the *greeters*, stay connected to the relays for whoever arrives, and the rest leave, so the relays see less of who is here. Greeters introduce members to each other over the links there already are. Every machine works out the same two from who is online, a different two each day, and the next in line steps up when one goes. Anyone can [put an always-on machine forward](GUIDE.md#staying-in-sync) for the job. The rules are in [REPLICATION.md](REPLICATION.md#71-greeters).

Links and relay connections are pinged and replaced when they go quiet, and reconnect for as long as the host runs. Changes are forwarded, so members who are never online together still get each other's writes through anyone who is.

Each machine learns its public address from public STUN servers (Google's and Cloudflare's by default). If two machines can't reach each other directly, a TURN server on your own account carries their link: see [Do I need a TURN server?](GUIDE.md#do-i-need-a-turn-server).

## Join codes

A code is `vine1_<room>.<secret>`, one per invite, answered by the admin machine that made it.

The newcomer proves it knows the secret (HMAC-SHA-384) and holds its keys (an Ed25519 and an ML-DSA-87 signature), and receives the graph id, the group secret and the whole log, sealed with keys from the same post-quantum key exchange mixed with the code's secret. Each code lets in one machine. [Using join codes](GUIDE.md#join-codes).

## What agents can do

Agents only get the model's tools, never raw Cypher.

- The tools are defined in [`models/temporal-claims/tools.yaml`](../models/temporal-claims/tools.yaml). Read tools run a fixed Cypher query with a row limit.
- Write tools only check. The change itself is applied by fixed code in [`src/core/graph.ts`](../src/core/graph.ts), the same way on every machine.
- Agents are told how to write well by [`models/temporal-claims/instructions.md`](../models/temporal-claims/instructions.md): search first, link instead of duplicating, never decide who is right in a conflict.
- After a sync, each agent gets a digest of what the changes mean for its person ([what a sync tells you](GUIDE.md#what-a-sync-tells-you)).

## The views

Four [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) views ship in one bundle: the contexts panel, the explorer, the receipt with *Undo*, and conflicts.

They are served as `ui://` resources to agents that can show them, and on 127.0.0.1 behind a one-time token for agents that can't. The views never write to the graph themselves: they hand the action to the agent.

## Files on your machine

Everything is under `~/.local/share/vine-context/` (set `VINE_DATA_DIR` to move it).

| Path | What it is |
|---|---|
| `graphs/<name>` | The Relate directory store, built from the change log |
| `hosts/<name>/changes.jsonl` | Every change this machine has: signed, one per line |
| `hosts/<name>/group.json` | The graph's id and group secret. Only members have it |
| `hosts/<name>/invites.json`, `sharing.json`, `host.log` | Invites still waiting, the sharing setting, the host's log |
| `identity.json` | Your key. Keep it private: it is you in every context |

The example in this repo has the same layout under [`examples/data`](../examples/data). It ships a throwaway key for Craig, the member who created it, so an agent can be pointed at it as him; `vine demo` makes fresh keys for its four members each time it runs.

## Limits

- **Relate preview feature.** Search uses Relate's `hybrid-search` preview, so vine pins an exact version of `@relate/relate` ([`package.json`](../package.json)).
- **Search embedder.** By default search matches meaning with a small sentence model (bge-small) on the CPU, offline. It comes as an optional npm package for macOS (arm64, x64), Linux (x64, arm64; glibc 2.28 or newer) and Windows x64, each built and tested in CI on its own platform.
- **Fallback.** Where that package doesn't run, search matches words and word fragments instead, and `vine doctor` says so. `VINE_EMBEDDER=hash` chooses this outright.
- **Embedding services.** Search can use a service instead (`vine embedder add`): anything that speaks OpenAI's embeddings API, hosted or self-hosted. It sees the text of every claim and question on this machine. While it is away, claims are saved without a vector and get one later, and search matches keywords.
- **Vectors stay on each machine.** Members of one context can use different embedders; vectors are never synced.
- **Tested connections.** Replication was tested between processes on one machine, over real public relays, and between hosts in one process. Networks with strict NAT need a TURN server, on your own account: Vine ships none ([do I need one?](GUIDE.md#do-i-need-a-turn-server)).
- **Removal can't recall data.** A removed member keeps what they already received. Every other machine stops syncing with them and refuses their later changes, and any they back-date that the removing admin hadn't seen.
- **The old room lingers.** The group moves to a new secret the removed member doesn't have. Until every member has it (or 30 days pass), two of the machines that hold the old secret also wait in its room so a member who was away can find them. A removed member can see who comes back there, and their network addresses, but none of the context's changes. If they were offline when they were removed, an admin's machine stays there for them, for up to 30 days, to tell them.
- **Clocks.** Changes are ordered by their time, so members' clocks are assumed to be right.
- **Size.** Contexts of 10 to 51 members were tested on one server, with every write reaching every copy ([what was measured](MEASURED.md#how-many-members-can-share-one-context)). A new member downloads the whole log: joining a context of 1,000 claims took 17.6 s, and joining one of 2,000 failed at the 30-second join timeout.
- **Platforms.** It runs as a local process, so it needs a desktop machine and an agent that can start a local MCP server. Phones, and assistants that only reach remote MCP servers over HTTPS, can't connect yet. Autostart is macOS only.
