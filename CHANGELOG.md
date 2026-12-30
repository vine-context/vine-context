# Changelog

## 0.7.0 (2026-12-30)

### Fewer members at the relays

Every member's machine used to stay connected to the public Nostr relays the whole time it was online. The relays can't read anything, but each could see which IP addresses share a context, and for how long. Now two members, the greeters, stay to let others in, and everyone else leaves the relays about a minute after linking. It makes a difference from three members online.

- **Members are introduced to each other** over the links there already are, so someone who can't be reached by one member is tried by the others.
- **The greeters change daily,** and the next in line steps up when one goes offline. Everyone goes back to the relays when they have no links.
- **Volunteer an always-on machine** with `vine greeter on --context <name>`, or by asking your agent. It is picked first. The relays see its IP address for as long as it greets.
- **"Online" now includes members this machine has no direct link to,** in groups too large for everyone to be linked.
- **A clearer Settings tab** in the contexts panel: short rows in sections, switches where there were buttons, details closed until you ask, and the steps for adding a TURN server.

Members on earlier versions still sync with this one. They stay at the relays until they update. `VINE_GREETERS=off` keeps a machine there too.

Also fixed: after someone was removed, an admin's machine could stay listening in the group's earlier room for up to 30 days, though the person removed had already heard.

## 0.6.2 (2026-12-29)

### Embedder 0.2.3 and library updates

The semantic embedder is rebuilt with napi 3.18, and the cryptography and Nostr libraries are on their latest minor versions. Nothing changes in how Vine works.

## 0.6.1 (2026-12-23)

### The installers show what they are doing

- `install.sh` and `install.ps1` show a progress bar with the size while they download, and end each step on one line. In a pipe or CI they print plain lines.
- `install.sh` offers to add vine to your PATH, in the profile your shell reads (zsh, bash or fish), and says at the end when a new terminal is needed. `VINE_NO_PATH=1` leaves the profile alone, as it does on Windows.
- Ctrl-C during the download stops cleanly, and leaves nothing behind.

## 0.6.0 (2026-12-23)

### Setup has a new look

- `vine setup` asks everything at the start (your name, and whether to go ahead), then does the work without interrupting. You can see the commands before you agree to them.
- Every wait shows a spinner that says what is happening, and for how long once it takes more than two seconds.
- What npm and your agents print is kept back. When one fails, setup says why in a line or two, gives the way out, and says where the full output is.
- It suits the terminal: narrow windows, no colour (`NO_COLOR`), no symbols, pipes, CI and screen readers (`ACCESSIBLE=1`) each get output that reads well there.
- A TURN server is no longer a question. Setup says when your network may need one and which command adds it, and `vine setup --turn cloudflare` still sets it up in one go.
- `vine setup --agent other` prints the settings for Cursor or any other agent. It was `--agent none`, which still works.

## 0.5.4 (2026-12-23)

### A machine that pauses keeps its links

A machine that paused for longer than a link may be silent took its own pause for the other side's silence, and dropped links that were fine. It now asks once more before it lets a link go.

### Someone removed while offline is told when they come back

Removing someone from a context while their machine was offline left them with no word of it: Vine just stopped syncing. Now an admin's machine tells theirs when it comes back, within 30 days, and sends nothing else that happened since. Only the admin's machine needs this version.

## 0.5.3 (2026-12-23)

### `vine example` leaves out Relate's writer markers

The example stores no longer ship the `.cypherlite.writer` files that Relate leaves while a store is open for writing, and `vine example` skips them when it copies a store. (The `.cypherlite.lock` files stay: they are part of the store, and it won't open without them.)

### Faster joins where UDP is blocked

On a network that blocks UDP, a join through a TURN server now takes about 2.5 seconds. It took about 14 when the server was set for UDP. Such a server is now asked over TCP from the start, not only after 6 seconds without an answer, and once a TURN server has lent an address Vine waits only half a second for others.

### Machines link again promptly when a first try goes wrong

Two members' machines could take 30 seconds or more to link, and so to sync, in two cases: when the connection between them failed on one side only, and the other side kept waiting on it; and when someone had only just joined, and a machine that hadn't heard of them yet ignored their first hello. Both now recover within a few seconds. For the first case both machines need this version; older ones still link as before.

### Adding a claim that repeats another says so

Adding a claim that a current one already makes recorded it a second time and said nothing. It is still recorded, but the result of `add_claim` now lists the claims it repeats under `repeats`, with a `note` that suggests linking the two with SUPPORTS or withdrawing the new one. Case and punctuation don't matter. A claim that is close but not the same is listed too, since it may correct or contradict the one it resembles. Claims are compared by their words, so the same fact in quite different words is not noticed.

### Setup's lines for other agents name the new vine when an older one comes first on the PATH

When `vine setup` installs or finds this version but an older `vine` comes first on your PATH, the MCP settings it prints for other agents (Cursor, VS Code, Claude Desktop…) now name the new vine by its full path. Before, they named the older one, so an agent set up from them started the old version. If setup can't find the new one, it says next to the settings that they start the old one. The README now suggests `npx vine-context@latest setup`, since `npx vine-context` runs an older copy already installed.

### Setup is clearer about what matters

- A fresh install no longer warns that the plugin is newer than vine while that release is still being built, when there was nothing to update to.
- Setup no longer walks you into a Cloudflare form when you press Enter on a network that may need TURN. Skipping is the default, `vine setup --yes` no longer fails there, and it tells you the command to add one later.
- Ctrl-C at any question stops setup and says what was already done. At the hidden key question it used to carry on.
- Setup ends on what to do next. The settings for other agents are printed only when it found neither Claude Code nor Codex, or with `--agent none`.

## 0.5.2 (2026-12-23)

### Updating with the installer keeps your contexts

On macOS and Linux, running `install.sh` again to update deleted the contexts and the identity on that machine, because the installer replaced the whole of `~/.local/share/vine-context`, where Vine also keeps its data. It now replaces only its own files there. It also installs beside the data of a Vine that npm installed, where it used to stop. Windows and npm installs were not affected.

## 0.5.1 (2026-12-22)

### Embedder 0.2.2 and Relate 1.7.0

The semantic embedder is rebuilt with tract-onnx 0.23.12, and Vine now runs on Relate 1.7.0 (1.6.0 was skipped because it broke hybrid search). Search results are unchanged.

## 0.5.0 (2026-12-22)

### An empty reply is refused

`add_claim`, `ask_question` and `search` refuse text with no letter or digit, but `reply` accepted it, so a thread could get a reply that is only spaces or punctuation. `reply` now refuses it with the same message, `'text' needs at least one letter or digit.`

### Tool descriptions reach agents whole

Six descriptions of tool arguments in `models/temporal-claims/tools.yaml` (and one in `model.yaml`) had commas and were written unquoted inside `{ }`, so YAML ended each one at its first comma. Agents saw `add_claim`'s `source` as "Where it came from (URL" and `search`'s `kind` as "Only claims". They are quoted now, and a test checks them.

### An unknown command says so

`vine join`, `vine invite` or any other command vine doesn't have printed the help and exited 2, with nothing saying the command was unknown. It now says so first, for example: Unknown command 'join'. Run `vine --help` to see the commands. Someone who expects a `vine join` command, which doesn't exist, is told plainly.

### TURN over TCP and TLS works: WebRTC is now werift

Vine's links now use [werift](https://github.com/shinyoshiaki/werift-webrtc), WebRTC written in TypeScript, in place of node-datachannel. node-datachannel's prebuilt library (libjuice) couldn't reach a TURN server over TCP or TLS: `vine turn set --tcp` and `--tls` were saved but did nothing, and so did Cloudflare's TURN over TLS on port 443. Those are what a network that blocks UDP needs, and they work now. A TURN server set for UDP also falls back to TCP when UDP gets no answer.

Members on earlier versions still link with this one: the connection is standard WebRTC either way. There's no native WebRTC binary any more, so installs are smaller (werift is bundled into `dist/cli.js`), and `vine doctor`'s check is now called `webrtc`.

A `--tcp` or `--tls` setting made with an earlier version starts working after the upgrade, with nothing to set again. When UDP looks blocked, `vine doctor` and `vine setup` now suggest TURN over TLS on port 443, and so does the error when a join can't connect.

## 0.4.2 (2026-12-18)

### A tidier interface, in the views and the browser app

A review of every screen, at desktop and phone widths.

- The explorer's details lead with who recorded an item, when and from what source. Its ids, keys and change id are folded under "Ids and signature".
- Opening the explorer in a chat with no context shows a plain "No context in this chat yet" with a button to choose one, in place of the instructions written for the agent.
- On a narrow screen, Answer, Open and Keep this one are no longer cut off at the edge of a question, claim or conflict.
- A conflict shows its two claims one over the other with "both can't be true" between them, at every width.
- Recent activity says "You added a stronger signing key" and "You are now called …" where it said "you pq_key" and "you is now called …".
- The browser app: the first visit's two choices line up, card headings are a size smaller, "Chat is off" sits in the middle of its space, Settings no longer has an empty bar above it, selecting an item in the graph no longer pushes the graph down the page, and a phone's header keeps the context's name readable.
- In `vine ui` and `vine demo`, the views use the browser app's and vine-context.org's look: a near-white page, white surfaces and 8px corners, in place of the cream page and pill buttons. Inside an agent's chat they still take the chat's own page colours.

## 0.4.1 (2026-12-17)

### Embedder 0.2.1

The search embedder is rebuilt with napi 3.17.0 and napi-derive 3.8.0. Nothing changes in how search behaves.

## 0.4.0 (2026-12-09)

### Search reranks its results

`search` now reorders its first twenty results with a small cross-encoder (ms-marco-TinyBERT-L-2-v2, int8, about 5 MB), the one the browser app already used. It reads the question and each result together, so the claim that answers the question comes first more often. It runs on this machine, in the same addon as the sentence model, and nothing is sent anywhere.

It comes with the embedder packages (0.2.0). Where the package isn't installed, search keeps its own order, as before. `VINE_RERANK=off` turns it off, and `vine doctor` says whether it is in use. Each result gains a `rerank` score beside `score`.

## 0.3.8 (2026-12-08)

### The MCP Registry listing is published by the release

Each release now ends by publishing `server.json` to the
[MCP Registry](https://registry.modelcontextprotocol.io), so the listing
`io.github.vine-context/vine-context` carries the version just released. Nobody
logs in to do it: the registry trusts the release workflow through GitHub's OIDC
token. This release is the first to be listed that way.

## 0.3.7 (2026-12-08)

### Embedder 0.1.2

The search embedder is rebuilt with tract-onnx 0.23.11. Nothing changes in how search behaves.

## 0.3.6 (2026-12-08)

### A listing in the MCP Registry

`package.json` now carries `mcpName` (`io.github.vine-context/vine-context`), which the
[MCP Registry](https://registry.modelcontextprotocol.io) reads from the npm package to
confirm who owns the listing, and `server.json` describes the server to it: the npm
package, started as `vine-context mcp` over stdio. `npm version` keeps `server.json`'s
versions the same as the package's. Publishing the listing is a separate step, run by
hand with `mcp-publisher publish` after a release.

## 0.3.5 (2026-12-07)

### A worked example from a real incident

`vine example --real` copies out a second example store: the GitLab.com database outage of 31 Jan 2017, as 32 claims written by hand from GitLab's two public posts. `docs/REAL-CASE.md` says what is GitLab's and what is ours, and gives the queries to run on it.

## 0.3.4 (2026-12-07)

### Joining works with a TURN relay set

With a Cloudflare relay set, a link waited for every relay server to finish answering before it sent its addresses. One slow server held that up for 20 seconds or more on each side, so joins ran past the 30-second limit, including joins that worked without a relay. A link now sends its addresses once the relay's address is in and nothing new has come for 1.5 seconds, and after 8 seconds at most.

Measured on seven networks (home, a pod network and five NordVPN exits), every ordered pair: 17 of 42 joined before, 40 of 42 after, with the other two lost to the test rig.

## 0.3.3 (2026-12-07)

### Tidier help, and a note in the example store

`vine --help` no longer lists `minilm`, which only works in a development build. The example store has a `README.txt` saying to copy it before opening it with `relate`.

## 0.3.2 (2026-12-07)

### A clearer message when a join gets no answer

When nobody answers a join code, the message now also says that a network may be blocking direct connections and to run `vine doctor`. The guide has a new section, "If a join fails".

### One product name

The product is called Vine Context everywhere. `vine --help`, the page titles, the package and plugin descriptions and the logo label no longer add "P2P Shared Context Graphs" as a second name.

## 0.3.1 (2026-12-06)

### The contexts panel and explorer open in the chat for a large context

`open_view` used to send a view the whole context, which Claude Code refused
once it grew past about 100 KB. It now sends the first page, and the contexts
panel and explorer fetch the rest themselves.

### A shorter vine-context skill

The skill no longer repeats what `model_guide` already tells agents about
threads, answers, searching first and ids, and its TURN advice is one bullet.

### Plainer tool descriptions and help

Some tool descriptions (add_claim, ask_question, search, what_if, use_context) and two lines of `vine help` are shorter and plainer. What they do has not changed.

### Plainer wording in the views and the Claude Code panel

Help text, empty states, toasts and tooltips in the contexts panel, receipt, conflicts view and Claude Code panel are shorter and say one thing each. Conflicts offer *Neither: replace both*, as the guide calls it.

## 0.3.0 (2026-12-05)

### Post-quantum protection for links, joins and signatures

Links between members, and the join that hands a newcomer the graph, now agree keys of their own with a hybrid post-quantum key exchange (X25519 and ML-KEM-1024), mixed with the group secret or the join code's secret, and seal every frame with AES-256-GCM. WebRTC's DTLS still encrypts the channel, but agrees its keys with elliptic curves only, so a recording of a link could otherwise be opened by a future quantum computer.

Every change is now signed twice: with the member's Ed25519 key, as before, and with an ML-DSA-87 key that each machine makes on first use. A new context holds its creator and everyone who joins to their ML-DSA key from the start. In a context from before this release, each member's vine registers its key the first time it opens the context after updating; from then on a change of theirs counts only with that key's signature, so forging their Ed25519 signature is no longer enough to write as them. The link and join handshakes are signed with both keys too.

`context_info` reports this under `post_quantum`: the algorithms in use, how many members have a key, and who hasn't yet (their vine needs updating, or hasn't opened the context since).

This changes the sync protocol (2 to 3): every member needs this version to link, and a join code must be made and used on it. Members on an older vine are told to update, as before. Each change is about 6 KB larger on disk and on the wire.

Not covered: the signalling messages are sealed as before (AES-256-GCM under a key from the group secret, which a quantum computer doesn't weaken in practice); the libraries are not FIPS-validated; and a member who never updates stays on Ed25519 alone. [How it works](docs/HOW-IT-WORKS.md#post-quantum-signatures) has the detail.

## 0.2.22 (2026-12-05)

### Setup checks vine is reachable after installing it

`vine setup` now checks that `vine` is on your PATH after `npm install -g`, and says how to fix it when npm's global folder isn't on your PATH or an older vine comes first. When `vine` isn't on your PATH, the lines it prints for other agents start vine with `npx -y vine-context mcp` instead of a bare `vine` that wouldn't start. The guide says what to do when an agent such as opencode can't start `vine`.

## 0.2.21 (2026-12-05)

### The band keeps its open arrow in view

In the Claude app the band above the prompt cuts the context names and the
latest news short, so who's online and the ❯ button always stay at the right
end; with the pointer on the band, the whole line shows under it. Buttons
beside a row's text in the panel, such as "Open ›", keep their full width.

## 0.2.20 (2026-12-05)

### `vine demo` dates the story when it happened

`vine demo` replays the example story through four live hosts, and each change
used to carry the moment it was replayed, so the whole history fitted in a
minute and the explorer's "As of" slider moved by seconds. Each change is now
dated when it happened in the story, 15 to 25 Nov 2026, as in the example
store: drag the slider back to see the graph as it stood on any of those days.
The changes are signed, checked and carried between the hosts as before. When
the story ends the hosts go back to the machine's clock, so anything written
afterwards carries its real time.

Only the hosts `vine demo` starts are given the story's clock, in code. No
command, tool argument or environment variable sets the time of a change.

## 0.2.19 (2026-12-04)

### Tighter corners on the conflicts view

The two sides of a conflict sit inside a card, so their corners are now the
theme's smaller step (8px in the browser app, 12px in an agent's chat) in
place of its largest. They had the most rounding of anything in the views.

## 0.2.18 (2026-12-04)

### The time slider's date shows seconds for a short history

The explorer's "As of" label rounded to the minute, so in `vine demo` or a context only minutes old every slider position read the same time. When the history spans less than six hours, the label now shows seconds too.

## 0.2.17 (2026-12-04)

### The web app asks for your name

A first visit to the web app asks for the name other members will see, with a
random first name offered to keep or replace. A new browser no longer starts
as "Craig" in the example: the visitor is its creator under their own name.

## 0.2.16 (2026-12-03)

### The Explorer's graph follows the time slider

Dragging the *As of* slider now redraws the graph as you go, so you watch it shrink to what the team knew then and grow back. Before, the graph only changed when you let go.

## 0.2.15 (2026-12-03)

### The graph explorer can fill a panel

The explorer view takes `fill`, for a host that gives it a panel of its own:
it leaves out its heading and the graph takes the panel's height. The browser
app uses it for its graph panel; an agent's chat shows the explorer as before.

## 0.2.14 (2026-12-03)

### An installer for Windows that needs no Node

Windows x64 gets the standalone bundle macOS and Linux have: in PowerShell, `irm https://github.com/vine-context/vine-context/releases/latest/download/install.ps1 | iex` downloads it, checks its sha256, unpacks it to `%LOCALAPPDATA%\vine-context`, adds its `bin` folder to the user PATH and runs `vine setup`. The bundle runs Node's own signed `node.exe` through a `vine.cmd` launcher. A vine installed this way names that command when a newer release is out, and `vine setup` names it when `vine` isn't on the PATH.

## 0.2.13 (2026-12-02)

### A join code that couldn't connect is reported to whoever made it

When someone uses a join code and the two machines find each other but their
networks won't let them connect, the machine that made the code now says so
(in its log, and as news to the agent in a chat that uses the context), with the same TURN
advice the newcomer gets. Before, only the newcomer saw an error. The code
still works afterwards.

## 0.2.12 (2026-12-02)

### Two dead signalling relays replaced

`wss://offchain.pub` and `wss://nos.lol` stopped answering, so every start
spent time retrying them and filled the browser's console with errors. The
default list now has `wss://relay.damus.io` and `wss://nostr.oxtr.dev` in
their place. Machines on an older vine still meet newer ones on the three
relays both lists share.

## 0.2.11 (2026-12-02)

### Search can use an embedding service of your choice

Search still turns text into vectors on your own machine by default. You can
now choose a service instead: OpenAI, or anything that speaks OpenAI's
embeddings API, hosted (Mistral, Together, Jina, Voyage, Azure's `/openai/v1`
API, LiteLLM and other gateways) or self-hosted (Ollama, LM Studio, vLLM,
LocalAI, llama.cpp, Hugging Face TEI, Infinity).

- `vine embedder add NAME --provider openai|ollama ...` saves a profile, with
  its key in your keychain, an environment variable or a file only you can
  read; `vine embedder use NAME` turns it on; `vine embedder show` says where
  each setting came from; `vine embedder test` sends one text.
- Or set it all with environment variables: `VINE_EMBEDDER=openai` or
  `ollama`, with `VINE_EMBEDDER_MODEL`, `_BASE_URL`, `_DIMENSIONS`,
  `_API_KEY`, `_HEADERS` and others, or the provider's own `OPENAI_API_KEY`,
  `OPENAI_BASE_URL` and `OLLAMA_HOST`. A provider's key alone never turns a
  service on.
- The service sees the text of every claim and question in your contexts on
  this machine. Other members' copies are not affected: each machine makes its
  own vectors, and they are never synced.
- When the service is away, claims are still saved, without a search vector,
  and get one when it answers again; searches match keywords meanwhile.
- Models that want a prefix before queries and stored text (nomic-embed-text,
  e5, bge) can have one; Ollama's common models get theirs by default.

### The Explorer opens from Claude Code

- `/explorer` opens the chat's context as a graph in the browser: its claims,
  questions and the links between them, with a key, a filter and a time
  slider. It updates by itself.
- The `/contexts` panel's header has *Explorer ›*, which does the same.
- Neither sends a prompt to the agent: the server opens the tab.

## 0.2.10 (2026-12-01)

### A removed member can't date a change before their removal

A change's time is set by its author, so a removed or demoted member could
sign a change dated before their removal and every machine accepted it. A
removal, and a role change that lowers a role, now says how many of that
member's changes the admin held. Anything of theirs beyond that, dated at or
before the removal and needing the role they lost, is refused on every
machine.

- Any admin's removal refuses the member's backdated claims, replies, links
  and withdrawals.
- Only the creator's removal or demotion refuses backdated membership
  changes, such as a removed admin "earlier" removing someone or adding a
  key of their own. When another admin removes an admin, the creator should
  remove them too.

- What a member honestly wrote but had not yet sent to that admin is refused
  too.
- Every member needs 0.2.10 for this to hold: older versions ignore the
  cutoff. Removals made before 0.2.10 work as they did.
- The rule is in [docs/REPLICATION.md](docs/REPLICATION.md).

### Six more ways to read the graph

Each follows links further than one step, and needs no model key:

- `impact`: what rests on a claim, any number of steps of support forward
  (the opposite of `basis`), with the other support each has left.
- `what_if`: what withdrawing a claim would do. The withdrawal is made in a
  transaction, read and rolled back: questions that would reopen, replaced
  claims that would be current again, conflicts that would go away.
- `review`: claims whose support includes a replaced, withdrawn or
  contradicted claim; open questions whose answer lapsed; unsupported claims
  that others rest on; claims whose whole support comes from one member.
- `belief_diff`: what changed between two moments.
- `connection`: the shortest chain of links between two items.
- `corrections`: who replaces, contradicts and answers whom.

`thread` now sorts a question's replies and answers oldest first in the
query itself; it had relied on the order the store happened to return them in.

### Search by meaning on older Linux

The Linux embedder packages (0.1.0) were linked against the build machine's
glibc, 2.43, so on Ubuntu 24.04 (2.39), Debian 12 (2.36) and anything older
the addon did not load and search fell back to matching words. The embedder
packages are now 0.1.1, and the Linux ones are linked against glibc 2.28:
they load on Debian 10, Ubuntu 20.04, RHEL 8 and everything newer. The
macOS and Windows packages are rebuilt unchanged.

- `npm run build:embedder -- --target x86_64-unknown-linux-gnu.2.28` builds
  against a named glibc (it needs zig and cargo-zigbuild).
- CI fails the Linux builds if the addon asks for a glibc newer than 2.28,
  and loads the addon in a Debian 12 container.
- The embedder tests skip where the addon is there but cannot load, instead
  of failing; `vine doctor` already says when that is so.

## 0.2.9 (2026-12-01)

### Search no longer matches on pronouns and other filler words

The keyword half of search left out only a few very common words, so a
question like "when do we ship?" matched every claim containing "we", and
that keyword match could outrank a claim whose meaning was the better fit.
Search now leaves out pronouns, auxiliary and modal verbs, determiners,
conjunctions, common prepositions and the pieces contractions split into
("we'll", "they've"). The list holds only grammar words, nothing that could
name a topic. A query made only of such words ("who are we?") still searches
on all of them.

- The offline hash embedder uses the same list, so its vectors change. It is
  now named `hash-256-v2`: a graph whose vectors the old list made
  (`hash-256`) makes them again the next time it opens. Vectors never leave
  the machine, so peers see no change. `VINE_EMBEDDER=hash-256` still works.
- Graphs that use a sentence model keep their vectors; only their keyword
  matching changes.

## 0.2.8 (2026-11-30)

### A new context saves all claims and questions

A new context used to need a description of what it was for, and the agent
asked for one before it would record anything. Now a new context saves all
claims and questions from the chat, whatever the subject, and the agent
records every decision, fact and open question. The other choice is to save
only claims and questions about a topic.

- The panels' *Create a new context* step and a context's ✎ offer the two
  choices: *Save all claims and questions* (chosen to begin with) and *Save
  only claims and questions about the topic*, with a *Topic* field.
- `use_context` starts a context that saves everything; its `description` is
  now the topic, and is only needed to limit it. `update_context` takes
  `save_all` to go back from a topic to everything.
- `context_info`, the session briefing and `model_guide` tell the agent which
  it is.

Nothing changes in what members sync: the topic is the context's description,
and a context with none saves everything. A context that already has a
description keeps it, as its topic.

### The panel opens in the browser by itself

- The first time an agent starts vine on a machine, the contexts panel opens
  in the browser once, and the agent is told so it can say what it is.
- `open_view` opens the view in the browser by itself when the agent can't
  show views in the chat; `browser` no longer has to be passed. `browser:
  false` stops it, and `browser: true` still gives only the link.
- It doesn't open in CI, over SSH or on a Linux machine with no display.
  `VINE_NO_OPEN=1` turns it off.

### Your agent relays what others add as you work

The news an agent gets from other members said what their changes meant for
you (a claim replaced, a question answered, a new conflict), but not what was
simply new. It now also lists each question someone asked and each claim
someone recorded, questions near the top. The hook beside a prompt tells the
agent that you haven't seen any of it, so it passes on the important ones:
new questions first, then the claims that bear on what you're doing.

### `vine setup` prints less, and lines it up

Each step has a heading (*Step 2 of 7: Your agents*) and one line per result,
starting with a mark: `✓`, `→`, `–`, `!` or `✗`. Long lines wrap under
themselves. The machine checks list only the ones that need a look, and the
TURN explanation shows only when there is something to decide. Setup ends
with a summary, numbered next steps, and the lines for other agents, which
used to sit in the middle of step 2. Marks and headings are coloured in a
terminal that takes colour (`NO_COLOR` turns that off).

### The README and guide lead with four steps

Install, restart your agent, start a context, invite someone. What setup does
is a table of its seven steps.

## 0.2.7 (2026-11-30)

### MCP Apps library updated

The views and the `vine ui` page are built with version 2.0.4 of the MCP Apps
library (`@modelcontextprotocol/ext-apps`), up from 1.7.5. The `vine ui` page
makes its MCP client from `@modelcontextprotocol/client` 2.4.0, which that
library now builds on. Nothing changes in how the views look or work. The MCP
server and the CLI stay on version 1 of the MCP SDK.

## 0.2.6 (2026-11-30)

### Install without Node

The README and the guide now lead with the installer, which carries its own
Node, for macOS and Linux:
`curl -fsSL https://github.com/vine-context/vine-context/releases/latest/download/install.sh | sh`.
`npx vine-context setup` stays for any platform with Node 20 or later,
including Windows. After the installer the example is `vine demo`.

### Update messages fit how vine was installed

vine told everyone to update with `npm install -g vine-context`, which a
machine set up by the installer may not have. Installed that way, it now names
the installer instead: in the notice that a newer release is out, when the
plugin and the `vine` command are different versions, and when two machines
can't sync or join because one is older. A message about someone else's vine
no longer names a command, since vine can't know how theirs was installed.

`vine setup` from the installer's bundle no longer offers an npm install. If
`vine` is missing from the PATH, or an older one comes first, it says so and
what to do.

### The update check asks where this vine updates from

Installed by the installer, vine asks GitHub for the latest release instead of
npm's registry, and counts a release only once it carries the bundle for this
platform. `vine doctor` names which of the two it asked.
## 0.2.5 (2026-11-30)

### Hooks without Node

The plugin's hooks (Claude Code and Codex) ran `node` to start a small wrapper
script, so they failed on a machine that has vine from the standalone bundle
and no Node of its own: the chat got no briefing on its context and no news of
other members' changes. The hooks now run `vine hook` directly, which needs
only `vine` on the PATH, as the MCP server already does. The wrapper script is
gone. It kept an older `vine` with no `hook` command from blocking a prompt;
every released version has that command.

## 0.2.4 (2026-11-30)

### Settle a conflict with a new claim

A conflict could only be settled by keeping one of its two sides. Its card now
also has *Neither: replace both*, in the `/contexts` panel and in the Contexts
view: you say what is right instead, and your agent records it as one claim
that replaces both. *Keep this one* works as before.

### Panel with a large context

The `/contexts` panel and the band above the prompt stopped drawing in Claude
once a context grew past about 100,000 characters of items and links: Claude
cuts off a tool result that large, and the panel tried to draw what it got
instead. The panel now reads the context's items in pages (`recent` takes
`snapshot_page`), fetching the later pages only when something has changed,
and an answer it can't read is shown as an error while the band keeps drawing.
The panel needs this version of `vine` to open a context that large.

### Console folded into the Contexts view

The console was a view of its own that repeated the Contexts view's people,
join codes and sharing, with no way from it to the rest of a context. It is
now a *Connection* section on the Contexts view's *Settings* tab: each
signalling relay and whether it is connected, the link to each member (direct
or relayed), the STUN and TURN servers, and what is still waiting to be sent.
`open_view` with `console` opens the Contexts view there. The Contexts view
and the Explorer each have a button that opens the other, and a receipt's
*Console* button is now *Open context*.

## 0.2.3 (2026-11-29)

### UI library from npm

The views now take their component library from npm as `@squonkstack/ui`
1.0.1, in place of the vendored `@squonk/ui` 9.1.0 tarball. It is the same
build under its public name, so the views look and behave as before.

## 0.2.2 (2026-11-29)

### Relate 1.3.0

Vine now embeds `@relate/relate` 1.3.0 (it was 1.0.1). A store written by
1.0.1 opens, searches and takes writes under 1.3.0, and vine 0.2.1 still reads
a store after 1.3.0 has written to it.

### Dependency updates

nostr-tools 2.26.1, and for the build: vitest 5.1.2, `@types/react` 19.3.3,
`@types/node` 26, napi 3.16.3 in the embedder's lockfile, and newer GitHub
Actions. The embedder packages on npm stay at 0.1.0.

### README

The try-it prompts no longer use people's names.

## 0.2.1 (2026-11-29)

### The repo moved to github.com/vine-context/vine-context

The repo now belongs to the vine-context organization. `vine setup` and the
docs give `claude plugin marketplace add vine-context/vine-context`; the old
CraigDeverall/vine-context address redirects.

### A notice when a newer release is out

Vine asks npm's registry for the latest vine-context version, at most once a
day, and tells your agent when a newer one is out; `vine doctor` has a "latest
release" check. It sends nothing about you or your contexts, never updates
itself, and `VINE_NO_UPDATE_CHECK=1` turns it off.

### The embedder packages keep their own version

`npm run pack:embedder` stamps the embedder package with the version pinned in
`optionalDependencies`, not vine's, so a rebuilt embedder is the one vine asks
for.

## 0.2.0 (2026-11-29)

### Versions kept in step

`npm version` now bumps the version in both plugin manifests too, a test fails
if any copy differs, and CI fails when shipped code changed since the last
release tag without a bump. When the plugin and the `vine` command it runs are
different versions, the agent is told on its first tool call, and `vine doctor`
has an "agent plugin" check that says which to update.

### Removing someone changes the group secret

Removing a member now moves the group to a new secret the removed member
doesn't have. The admin's machine logs a `rekey` change with the secret's
hash, the secret is passed between members over their links, and machines
stay in the earlier room for up to 30 days so a member who was away is found
and given the new one.

The link and join handshakes now sign the connection's DTLS fingerprints, so
someone holding a group secret can't sit between two members and pass their
proofs along. **Every member needs this version or later:** a machine on an
earlier vine can't link or join, and is reported as needing an update.

A machine that fetches a context again with its join code (after losing its
copy) numbers its changes in a new lane, so it can't reuse a number another
member already holds.

### Setup for any MCP agent, and docs that start with setup

`vine setup` now prints, for agents other than Claude Code and Codex, the
command to give them (with vine's full path) and the entry most take in their
MCP settings. The guide lists where it goes for Cursor, VS Code with Copilot,
Gemini CLI, GitHub Copilot CLI, Grok CLI, Claude Desktop, Windsurf, Zed and
opencode. The README now starts with setup and with starting a group, with
things to try together; `vine demo` is the way to look first with no agent.

### What a claim rests on

`basis` is a new model tool: it follows `SUPPORTS` back from a claim any number
of steps, as of a moment, and marks evidence that was replaced, withdrawn or is
contradicted by a current claim. The MCP server lists 26 tools.

### A new example story

The example is now four people (Craig, Craigslist, Craigosaurus Rex and
Craiginator, all versions of the one Craig) building this project for the
hackathon, 15 to 25 Nov 2026. It replaces the Christmas party story in
`vine demo`, the shipped store (`examples/data/graphs/vine-entry`), the tests
and the docs. In `vine demo` the member who created the context goes offline
part way through, writes to his own copy, and catches up when he is back.

The last decision in the story rests on evidence three steps deep; by the end
one piece of it has been replaced and one is contested. The example store holds
23 claims, 7 questions, 2 replies and 32 relationships.

### Other changes

- `vine example [DIR]` copies the example Relate store to a folder, to open
  with Relate's own CLI.
- The explorer draws each relationship type in its own colour and line.
- The "no signalling relay" warning shows only when no member is linked.
- Lines people read leave out item ids; what agents are told keeps them.
- The slogan is "Vine Context – P2P Shared Context Graphs", and the byline
  under the mark is "Shared Graphs".
- `npm run bench:churn` measures whether members who come and go end up with
  the same graph ([docs/MEASURED.md](docs/MEASURED.md)).
- `npm run bench:recall` measures how much of the example story one member
  can answer from their own notes, against the shared graph.
- The README has a "Who can read it" section.

## 0.1.1 (2026-11-27)

### Fewer, smaller MCP tools

The MCP server lists 25 tools instead of 40, and their definitions (name,
description and input schema, from `tools/list`) are 17,535 characters instead
of 28,346. Nothing was removed: tools that were pairs or overlaps are now one
tool with an action, a mode or an option.

| Before | Now |
| --- | --- |
| `start_sharing` | `sharing` with `action: "on"` |
| `stop_sharing` | `sharing` with `action: "off"` |
| `sharing_status` | `sharing` with `action: "status"` |
| `set_turn_server` | `turn_server` with `action: "set"` |
| `remove_turn_server` | `turn_server` with `action: "clear"` |
| `add_context` | `use_context` with `mode: "add"` |
| `remove_context` | `use_context` with `mode: "remove"` |
| `context_details` (`name`) | `context_info` with `details: true` (`context`) |
| `context_activity` | `recent` with `activity: true` |
| `take_back` | `withdraw`, which undoes a write that is still only on this machine (the result says `taken_back`), and withdraws it otherwise; `undo_only: true` never withdraws |
| `describe_context` (`description`) | `update_context` with `purpose` |
| `rename_context` (`name`, `to`) | `update_context` with `context` and `rename_to` |
| `set_my_name` (`name`) | `update_context` with `my_name` |
| `set_peer_role` | `manage_member` with `action: "set_role"` |
| `remove_peer` | `manage_member` with `action: "remove"` |
| `revoke_invite` (`id`) | `manage_member` with `action: "revoke_invite"` (`invite`) |
| `open_contexts` | `open_view` (the default view, `contexts`) |
| `open_console` | `open_view` with `view: "console"` |
| `explore_context` | `open_view` with `view: "explorer"` |
| `browser_view` | `open_view` with `browser: true` |

Unchanged: `add_claim`, `ask_question`, `reply`, `link`, `search`, `beliefs`,
`open_questions`, `thread`, `conflicts`, `history`, `model_guide`,
`join_context`, `share_context`, `find_context`, `link_folder`,
`delete_context`.

Also:

- Date arguments are listed as a plain `format: date` or `format: date-time`
  instead of a long validation pattern. They are checked as strictly as before
  where the call is handled, and a wrong one is refused with a message that
  says what a right one looks like.
- `withdraw` only undoes a new item without trace while nothing else links to
  it; otherwise it withdraws it, as before.
- `update_context` returns one key per thing changed (`purpose`, `renamed`,
  `my_name`).
- `open_view` is one tool for three views, so it names one view resource,
  `ui://vine/view`, which shows the view the call asked for.
- Where a name came from is reported as `chosen` (was `set_my_name`).
