# Vine Context in a browser tab

The browser app at [app.vine-context.org](https://app.vine-context.org/). This
folder builds vine for a browser with nothing under `src/` changed: the bundler
points each Node part that vine imports at a stand-in in `platform/`. The page
is hosted as static files and everything else runs on the visitor's computer:
their contexts, search, and chat.

For what the app does, see the main README,
[Try it in a browser tab](../../README.md#try-it-in-a-browser-tab). To build and
serve it on your machine, see [Run it](#run-it). Developer notes follow.

## The app

Built with `@squonkstack/ui` and the Vine Context theme, the same as vine's
views in `apps/src` (`app/`):

- **A first visit asks first** (`app/main.tsx`, `FirstChoice`): explore the
  hackathon demo (the example) or start fresh. Nothing runs until it is
  answered. The demo opens with its graph
  filling the page and nothing fetched: no Set up, search by words, chat off.
  The note over it offers **Turn on chat** (Settings, Search and chat) and
  **Start or join a context of your own**, which goes to Set up. It happens
  once (`vine-welcomed`), and not in a browser that was set up before or that
  opens the page on a profile (`#p=…`). On a narrow screen the example shows
  the graph where the chat would be, until a chat model is chosen.
- **Set up** (`app/Setup.tsx`), before the first context of one's own. It asks for a name, says
  what this browser can do (storage, space allowed, WebGPU) before fetching
  anything, then downloads what was chosen with progress: the sentence model
  for search by meaning, the reranker, and a chat model. Each part stands on
  its own: search matches words until the sentence model is in, and every
  action works from the forms with no chat model.
- **Install as an app** (`app/install.ts`, a card in Set up and in Settings,
  Search and chat). Installing doesn't raise the page's storage quota; it makes
  the browser far less likely to clear the contexts and models (Chrome and Edge
  count it towards persistent storage, Safari exempts Home Screen apps from its
  seven-day clearing) and opens a window of its own. Chrome and Edge get an
  Install button from `beforeinstallprompt`; iPhone, iPad and Safari on a Mac
  get the steps by hand; Firefox on a computer gets nothing. Set up also says
  whether the browser has agreed to keep the page's storage.
- **Start or join a context, or open the example.** The example is the one
  that ships with vine (`examples/data`: four people, ten days). It opens in
  a profile of its own, where the visitor is its creator and can change
  anything; it is not shared, because every visitor holds the same key.
- **A full-screen app, as Claude's and Codex's are** (`app/main.tsx`,
  `app/Shell.tsx`). Down the left: the context switcher (every context this
  browser holds, start or join one, manage them), **New context** (start one,
  or join with a code; for someone who has one already, these come before the
  example), **New chat**, and the context's saved chats; a link back to
  vine-context.org, then you and Settings at the foot. In the middle, the
  chat. On the right, a panel that can be resized or put away, switching
  between **Claims** (add, filter, search by meaning), **Questions** (ask,
  list) and **Conflicts** (vine's conflicts view; its "ask my agent to help
  settle it" goes to the chat). The header holds the context's name, its
  **people** as faces (who is linked now; the list and join codes open from
  them), a **View the graph** button and a toggle for the panel. The graph is
  a page of its own in the chat's place, with a way back to the chat and a
  **View in Neo4j Browser** button: that copies the context as one Cypher
  statement (`app/cypher.ts`: `MERGE` on each item's key, dates as dates, no
  search vectors) and opens Neo4j Browser, to paste into a database the
  person connects it to. A context lives inside the tab, where nothing can
  reach it over Bolt, so the graph is never put in an address. Your **name**
  at the foot of the sidebar is a button, and has a pencil beside it in the
  people list and a new chat's greeting: each opens a form over the page. Which panels are
  open and their sizes are kept between visits (`vine-layout`; the example keeps its
  own, `vine-layout-example`, and starts with the graph open and the panel
  put away). Narrower screens open
  the chats from the start edge, the panel from the end and the graph from
  the bottom, as drawers.
- **Chat** (`app/Chat.tsx`) is a normal chat: the model replies to whatever
  is said, and Vine Context is plugged in around it as the vine-context plugin
  is for Claude Code or Codex. A reply shows a row for each tool used, closed
  to one line; a row opens to vine's own view of the call (the receipt of a
  write with Undo and Withdraw) or to what went in and came back. The graph
  and the conflicts found open by themselves, as they are the answer. The eye
  beside the model's name opens or closes every row as replies arrive (kept
  in this browser, `vine-tools-open`); each row still opens or closes on its
  own. A turn always ends in words: a model that stops after its tool calls
  with nothing to say is asked once more for a reply with the tools off
  (`tool_choice: "none"`), and failing that the page says in a sentence what
  was recorded or found; a small in-browser model that says nothing is asked
  twice. There are two ways to a reply:
  - A model behind a server that takes tools (`models/agent.ts`) is given the
    context's tools and chooses among them itself, over several steps.
  - Any other model (a small one in the browser, or a server that refuses
    tools) replies freely with hooks around it (`models/harness.ts`). Before
    the turn the page searches the context for the message and hands the
    model what bears on it (what the reranker scores as unrelated is left
    out), and asks the measured one-step question of `models/chat.ts` (what
    does this message do?) so news is acknowledged rather than answered.
    After the turn, a fact, a decision or an unknown is **recorded** without
    asking, named and linked as before, and a question the context had
    nothing on is added to the open questions; the receipt under the reply
    can undo it. (Until 4 Dec 2026 each was offered, and recorded only when
    the person said so; Craig asked for it to record by itself.) Checked by hand with
    Qwen 3.5 0.8B on the example: replies take 7 to 9 s; its wording is
    loose (it can conflate or drop part of a message), and the suggestions
    were right on the three messages tried. The chat test sets score the
    old one-action loop (`turn`, unchanged), not this.
- **A model in the browser on a weak device** (20 Dec 2026, Craig's calls:
  phones struggled). An Ask / Add switch was tried for it the same day and
  taken out again in favour of what follows.
  - **Chat is turned off with a note** where the device can't run the model:
    no WebGPU, no half-precision shaders, a software adapter, or a device that
    reports 2 GB of memory or less (`fit`, `models/gpu.ts`). The note points to
    the Claims and Questions panel and to a model server.
  - **Waiting shows**: "Thinking…" and "Recording anything worth keeping…" have
    a wave of shade running across their letters (`Wave`, `.vine-wave` in
    `app/shell.css`; still for anyone who asks for reduced motion). When a
    reply from the model in the browser takes more than 8 s, a line under it
    says such models can be slow, more so on a phone, with a way to add a key.
  - The engine makes room for 2,048 tokens instead of WebLLM's 4,096
    (`CONTEXT_WINDOW`, `models/provider.ts`), which is memory a phone hasn't got.
- **Steps that run side by side** (20 Dec 2026, Craig): the search by the
  message's own words runs while the model reads the message, and is the one
  used when the model adds nothing to look up by. With a model server that
  turns tools down, what to record (the naming and link steps) is worked out
  while the reply is written, not after it: checked in Chromium with a stand-in
  server whose reply took 3 s, the link step was asked 10 ms after the reply
  was, and the receipt came with the reply. A model in the browser answers one
  request at a time (WebLLM holds a lock per model), so there it stays after
  the reply; running both at once there would take a second copy of the model.
- **Graph** (`app/Graph.tsx`) is vine's explorer view, `apps/src/views/Explorer.tsx`,
  with `fill` so it takes the panel's height and leaves out its own heading. The views are MCP Apps; `app/bridge.ts` gives them the bridge
  they expect, backed by the worker in place of an MCP host.
- **Installable** (`manifest.webmanifest`, `icons/`, `sw.js`): a browser
  offers to install the page as an app, with its own window and icon. The
  service worker keeps the page's own files and tries the network first, so
  the app opens with no network and a new version is used once published;
  it leaves every other address (models, relays, model servers) alone.
  `index.html` carries the manifest, icons, `theme-color` for each colour
  mode, and the Open Graph and Twitter tags a link preview needs.
- **Settings** (`app/SettingsArea.tsx`), from the cog, with a way back: your
  name (one for every context in this browser), the connection (a TURN relay
  form, and a check that runs by itself: it gathers candidates as a real link
  would, and says when the network gives a different public address to each
  STUN server, which means only a relay reaches members elsewhere), search and
  chat models, this browser's key, and the contexts this
  browser holds (**Contexts**, also behind "Manage contexts" in the context
  switcher, and a tap on the context's name in the header): what the context on
  screen is for, which an admin can change for every member, as
  `update_context`'s `purpose` does (`describe_context`); and open one, or
  delete this browser's copy of one.
- **Where the chat model comes from** (`models/provider.ts`): a small model
  in the browser on WebGPU (WebLLM), a server that speaks OpenAI's chat API
  (Ollama, LM Studio, llama.cpp, or a hosted model with a key kept in this
  browser), or none. The choice is one form (`app/ChatModel.tsx`) in Set up,
  in Settings, and in the dialog that the model's button under the chat
  opens. It puts your own model first, and offers one model for the browser:
  SmolLM2 360M (since 4 Dec 2026; before, Qwen 3.5 0.8B, or Gemma 3 1B where
  the graphics couldn't run that). Since 5 Dec 2026 it is the only one: a
  browser set up with another of the models moves to it. The others stay in
  `LOCAL_MODELS` for the chat tests.
- **Which chat models this computer can run** (`models/gpu.ts`). Set up asks
  the browser about its graphics before anything is fetched and rules a model
  out where it is certain it can't run: no WebGPU, a software adapter, no
  half-precision shaders (both models are built to need them), or less memory
  in the whole computer than the model needs for itself. A page can't ask how
  much graphics memory there is, so a computer that passes can still run out:
  when the graphics device is lost the chat says so in its own words with the
  way to another model, lets the engine go so the next message starts afresh,
  and remembers it, and Set up then marks that model "May not run here".
  Search by meaning and the reranker are not affected: they run on the
  processor (WASM). Checked in Chromium (Claude's pane) with an adapter made
  to report no half-precision shaders, and one whose device request fails as
  a lost device does; a real loss was seen once, on a Windows laptop
  (`DXGI_ERROR_DEVICE_HUNG`), before this was written, and has not been
  repeated with it.

`bench.html` is the earlier plain test page; `selftest.html` runs by itself.

## How it fits together

- **A worker is a whole vine machine** (`worker.ts`). It runs the same `Host`
  as `vine` in a terminal, with:
  - `platform/fs.ts` + `persist.ts`: vine's small files (change log, identity,
    group, invites) in memory, saved to one OPFS file.
  - `platform/relate.ts`: the WASM build of Relate behind the native module's
    shape. It has no transactions and no hybrid search, so rollback puts back
    property writes by hand and the two searches are fused in JS. A store
    that breaks is rebuilt from the change log.
  - `platform/embed.ts`: the sentence model under transformers.js. vine asks
    for a vector synchronously, so the worker makes it before a call and
    fills in vectors for claims that arrive from other members.
  - `platform/net.ts`: the host's local socket as an in-memory pair.
  - `platform/crypto.ts`: `node:crypto` over the `@noble` libraries.
  - `platform/ws.ts`: the `ws` package over the browser's WebSocket.
- **The page holds the WebRTC connections.** A browser offers WebRTC on a
  page only, and Relate's OPFS store in a worker only. So
  `platform/datachannel.ts` (worker) is a stand-in that tells
  `platform/rtc-page.ts` + `rtc-direct.ts` (page) what to do.
- Several tabs on one profile (`app/tabs.ts`). The OPFS file is held
  exclusively, so one tab runs vine: the first to take the profile's lock (Web
  Locks). The others are the same app with their requests sent to that tab
  over a `BroadcastChannel`, and vine's events sent back. When that tab closes,
  the next in line takes the lock and loads itself again as the one that runs
  vine. A chat model in the browser is loaded by each tab that chats.
  `#p=name` gives a tab another profile (lower-case letters and digits, 12 at
  most; anything else is `main`).
- A recorded text that says "I", "me" or "my" names the person instead, since
  others read it ("I am on the train" is recorded as "Craig is on the
  train"). With a small model it is one more short step (`models/chat.ts`,
  about 1.5 s, only for such a text), kept only when the result names the
  person and has no "I" left. The first step's prompt is as it was measured.
  Checked by hand with Qwen 3.5 0.8B on two messages; the chat test sets have
  not been re-run with it.

## What is kept in the browser, and where

Everything is kept under the page's address, per profile (`main` unless the
tab asked for another).

| What | Where | Notes |
|---|---|---|
| Your name, this browser's signing key, each context's group secret, change log and join codes | The worker's saved files: two OPFS slot files (`vine-<profile>.a.json`, `.b.json`) and a spare copy in IndexedDB (`vine-saved`) | Written by `platform/persist.ts` |
| Each context's store (the graph and its search vectors) | OPFS, `relate/vine-<profile>-<context>/` | Rebuilt from the change log if it breaks |
| Set up done, search by meaning, reranker, the chat model, and a model server's address and key | `localStorage`, `vine-settings-<profile>` | The key was already kept here and is not copied anywhere else |
| The TURN relay, with its name and password | `localStorage`, `vine-ice` | One for every profile |
| The context that was open last | `localStorage`, `vine-context-<profile>` | |
| Which panels are open (chats, context panel, graph), the panel's tab, and their sizes | `localStorage`, `vine-layout` and, for the example, `vine-layout-example` (`app/Shell.tsx`) | One for every profile but the example. Nothing secret |
| That the first visit has been sent to the example | `localStorage`, `vine-welcomed` (`app/main.tsx`) | |
| The page's own files, for opening with no network | Cache Storage, `vine-app-v1` (`sw.js`) | Only this address's files: no model, no data |
| That this browser has saved something (its key's fingerprint) | `localStorage`, `vine-known-<profile>` | For the "saved contexts are missing" notice |

| Chats with each context: the messages, the tool calls made for them, and the conversation as a model server takes it | IndexedDB, `vine-chats` (`app/chats.ts`), one record a chat, by profile and context | Unencrypted, as the claims are. No key or password is in a record |
| The chat each context was left on | `localStorage`, `vine-view-<profile>` | Its id only |

**Chats** are saved after every message. The list down the left shows a context's saved
chats, reopens one, starts a new one and deletes one; the chat that was open
comes back when the page is loaded again, and a reopened chat with a model
server carries on with what was said before. Checked in Chromium (Claude's
pane) with a stand-in model server by reading the records: two chats listed
after a reload, the first reopened and continued, one deleted. Not checked:
a chat with a model in the browser, and vine's views (a receipt, the graph)
in a reopened chat.

**Deleting a context** (Settings, Contexts) means what `delete_context` means
on a machine: this browser's copy goes and nothing is written to the context,
so it is not leaving the group. Other members keep their copies and still list
this browser's person. The worker's `remove` stops the context's host, removes
its store's folder from OPFS, removes its files, and then saves over both slot
files and the IndexedDB copy: an ordinary save leaves the save before it in
the other slot, which would still hold the deleted context's change log and
group secret. The page drops what it kept about the context in `localStorage`
and deletes its chats from IndexedDB.
Checked in Chromium (Claude's pane) by reading both slots, the copy and the
`relate` folder after deleting a context that was on screen, one that was
open behind another, one not opened since the page loaded, and the last one.

## Test results, 1 Dec 2026

Against a terminal host (`test-host.ts`: vine's `Host`, node-datachannel, the
public relays), on one Mac. `selftest.html` runs by itself in any browser, as
a first visit and then, after reloading itself, as a returning one.

| What | Result |
|---|---|
| vine's whole host and graph in a browser | Works. 20 tool calls (every read tool, `what_if`, fused search) answered correctly in 346 ms |
| Reload | The context reopens from OPFS with its claims and vectors; no rebuild. 0.8 s with 303 claims |
| Join a terminal host | 2.8 to 3.8 s |
| Mesh after joining | Links; a claim written in the tab reaches the terminal and the reverse, with the digest of what changed |
| Closed, then reopened | Relinked and caught up with a claim written meanwhile in 10.9 s |
| TURN only (both ends `relay`) | Joined in 2.8 s, linked in 4.9 s, route "relayed", claim synced |
| Browser to browser, no terminal | Works through TURN: one tab made the context and answered the join codes, two more joined, all three linked to each other. Not testable direct in Claude's pane (below) |
| 300 claims | Written, shared and given vectors; a new member's welcome carried 306 changes. Search 37 ms, add 28 ms, `beliefs` (200) 180 ms, `basis` 98 ms, `what_if` 19 ms |
| A forced storage failure | The store is emptied and rebuilt from the change log in 0.1 to 0.3 s, and the write that hit it goes through |
| Search by meaning | The sentence model (transformers.js) loads in 1.3 to 5.2 s; a question with no word in common finds its claim, including claims that came from the host |
| Sentence model against the native embedder | Cosine 0.9988 to 1.0 for the same texts; 29 ms a text |
| Safari 26.1 | `selftest.html` passed first and returning visits in every run after recovery was added (four runs). Before, 4 runs of 5: one hit `storage error: uncertain WAL outcome … close and reopen` |
| Chromium 156 (Claude's pane) | `selftest.html` passed, first and returning visit |
| Model tests on the WASM store, in Node | 35 of 35 (`vitest.wasm.config.ts`) |

## The chat model and the reranker, measured

**Chat model** (WebLLM on WebGPU, temperature 0, replies held to a JSON schema).
The test is `chattest.html` (`chattest.ts`, sets in `chat-test/sets.ts`, every
run's full log in `chat-test/results/`): vine's own search in the worker (the
sentence model, full text, the reranker), the options the app uses, and 20
messages a set, each scored on the action, the text recorded or the answer
given, and the link to an existing item. Two sets (`bakery`, `offsite`) were
used to tune the prompt. The third (`allotment`) was written and committed
before any of that tuning, and run once for each model at the end, with the
prompt frozen:

| Held-out set (`allotment`), real search | Download | Right action | Fully right | Links right | Links it shouldn't have made | Questions answered | Median seconds a turn |
|---|---|---|---|---|---|---|---|
| Qwen 3.5, 0.8B | about 0.4 GB | 19 / 20 | 17 / 20 | 4 / 4 | 0 | 3 / 5 | 5.1 |
| Qwen 3.5, 2B | about 1.0 GB | 19 / 20 | 18 / 20 | 4 / 4 | 0 | 4 / 5 | 7.7 |
| gpt-5.4-mini (hosted, for comparison) | none | 20 / 20 | 19 / 20 | 4 / 4 | 0 | 4 / 5 | 1.5 |

Set up gives each browser model's figures from this table and the next, in the same words.

**Smaller models tried, 3 Dec 2026.** After a Windows laptop
with weak graphics lost its GPU loading Qwen 0.8B, two models WebLLM lists with
less GPU memory were run once each on the same held-out set, same prompt, same
Mac and browser (Chromium 156, Claude's pane). Nothing in `models/provider.ts`
had to change to run them: both take the `enable_thinking` extra body and
neither writes a `<think>` block. Gemma 3 1B is offered in Set up only where
the graphics can't run Qwen 0.8B, as the lightest on graphics memory; LFM 2.5
350M is not offered. Qwen 0.8B stays the default, and Qwen 2B is no longer
offered to a browser that isn't already using it. The choices put the
person's own model first.

| Held-out set (`allotment`), real search | Download (measured) | GPU memory WebLLM states | Right action | Fully right | Links right | Links it shouldn't have made | Questions answered | Median seconds a turn |
|---|---|---|---|---|---|---|---|---|
| Qwen 3.5, 0.8B (from the table above) | about 0.4 GB | 1,629 MB | 19 / 20 | 17 / 20 | 4 / 4 | 0 | 3 / 5 | 5.1 |
| Gemma 3, 1B (`gemma3-1b-it-q4f16_1-MLC`) | 0.6 GB | 711 MB | 17 / 20 | 14 / 20 | 1 / 4 | 0 | 4 / 5 | 4.2 |
| LFM 2.5, 350M (`LFM2.5-350M-q4f16_1-MLC`) | 0.2 GB | 532 MB | 5 / 20 | 5 / 20 | 0 / 4 | 0 | 0 / 5 | 1.3 |
| SmolLM2, 360M (`SmolLM2-360M-Instruct-q4f16_1-MLC`), run 4 Dec 2026 | 0.2 GB | 376 MB | 12 / 20 | 9 / 20 | 1 / 4 | 0 | 3 / 5 | 2.2 |

- Gemma 3 1B is a bigger download than Qwen 0.8B, not a smaller one; only its
  stated GPU memory is lower. It recorded three of the four facts that should
  have been linked to an existing item without the link (two answers to open
  questions, one replacement marked as support), and took "It's still unclear
  whether…" and "What are you for?" as facts to record. Three fewer fully
  right and three fewer links is more than the one or two that another 20
  messages could reverse, and linking is what the prompt was tuned for. It
  is offered all the same (Craig's call) for a computer the Qwen models
  don't run on: it records and answers, and mostly misses the links.
- LFM 2.5 350M chose "list everything the group believes" or "show what is
  shaky" for most messages. Its page was hidden for the run (`hidden_ms`
  79,094), which the check below found does not change timing; the actions
  are wrong either way.
- SmolLM2 360M, tried a day later after Qwen 0.8B failed on an Android phone,
  took seven messages that state no fact for facts to record (two questions
  to look up, three unknowns, "Which of these should I double-check…" and
  "Good evening!"), and linked one fact of four. It is the one offered all
  the same (Craig's call, 4 Dec 2026): Qwen 0.8B took 41 s for a first reply
  on that phone and lost the graphics on the second, and a model that works
  is put ahead of one that records every message rightly. Whether it runs
  on that phone has not been tried.
  Tried by hand in the app (Chromium, the example): a question was answered
  from the context in 2.6 to 2.9 s; "Hi there!" was added to the open
  questions; one fact was recorded and another was not; and one reply was the
  same line 24 times, so a free reply is now cut where it starts repeating
  (`unlooped`, `models/harness.ts`) and asked for with a frequency penalty.
  A browser already set up with another model is offered both.
- Not tested: either model on the tuning sets, a prompt tuned for Gemma (the
  frozen prompt was tuned with Qwen 0.8B), and any Windows or weak-GPU
  machine. Whether either loads where Qwen 0.8B hung is not known.

**A question is searched for before it is recorded, 3 Dec 2026.** Tried in the
app, Gemma 3 1B took three questions the example context answers ("When is the
hackathon submission due?") for questions to record, and added each to the open
questions unread; Qwen 0.8B looked all three up. A claim was already searched
for before it was written (the link step); a question was not. Now `turn`
(`models/chat.ts`) searches for it first, as the page's rule and not on the
model's say-so:

- a result that bears on it (the same cut-off a lookup uses) is read by the
  answer step, and its answer is given instead of recording the question;
- if the answer step says the notebook doesn't have it (`NO_ANSWER`), or
  nothing bears on it, the question is recorded as before;
- an open question in nearly the same words (`sameWords`) is not opened
  twice: the reply says it is already open.

The first step's prompt is unchanged. All three sets were run again for both
models (`*.searchfirst.json`), right action / fully right / links right:

| | bakery | offsite | allotment |
|---|---|---|---|
| Qwen 0.8B, before | 19 / 17 / 3 of 4 | 19 / 16 / 3 of 4 | 19 / 17 / 4 of 4 |
| Qwen 0.8B, searching first | 19 / 17 / 3 of 4 | 19 / 16 / 3 of 4 | 19 / 17 / 4 of 4 |
| Gemma 3 1B, before | not run | not run | 17 / 14 / 1 of 4 |
| Gemma 3 1B, searching first | 19 / 16 / 1 of 4 | 17 / 11 / 0 of 4 | 17 / 14 / 1 of 4 |

- Nothing got worse: every one of Qwen's 60 turns came out as before, and
  each message that asks for a question to be recorded, and that the model
  took that way, was still recorded (seven for Gemma). Median seconds a turn did not move (5.1 for
  Qwen, 4.1 for Gemma): the search is under 0.1 s, and the answer step runs
  only when something bears on the question.
- The sets hardly hold the case. Of the turns where a model chose to record
  a question, one came out differently: Gemma's
  "Is there a date for the release?" (offsite) is now looked up, though its
  answer was "Yes". The tap question on `allotment` is still recorded, its
  claim falling under the cut-off as before.
- In the app (the example context, Chromium 156, Claude's pane), Gemma 3 1B
  with the rule: the submission date and how machines find each other were
  answered rightly; the judging weights were looked up and the right claim
  shown, with a garbled answer; "We still don't know who will record the demo
  video" was recorded as a question; the same unknown asked again in other
  words got "That is already an open question."
- Not fixed by this: Gemma links a new fact with the wrong kind of link or
  none. Qwen 0.8B was not tried in the app with the rule.

**A text that ends in a question mark is not kept as a fact, 3 Dec 2026.**
Gemma called some questions facts: "Add to the open questions: who will record
the demo video?" became a claim in the app, as "is lunch included?" did on
`offsite`. `turn` now overrules that: a text the model wants kept as a fact,
and that ends in "?", goes the way of a question (searched for first, as
above). A question mark inside the text changes nothing.

Gemma 3 1B's three sets were run again (`*.notfact.json`); two turns came out
differently and the other 58 as before:

| Gemma 3 1B | bakery | offsite | allotment |
|---|---|---|---|
| Searching first | 19 / 16 / 1 of 4 | 17 / 11 / 0 of 4 | 17 / 14 / 1 of 4 |
| And no fact ending in "?" | 19 / 16 / 1 of 4 | 18 / 12 / 0 of 4 | 17 / 14 / 1 of 4 |

- "Add to the open questions: is lunch included?" (offsite) is now recorded
  as a question.
- "What are you for?" (allotment) was recorded as a claim; now it is looked
  up, and the reply ("The question is about the greenhouse.") is still wrong,
  but nothing is written.
- Qwen 0.8B was not run again: in its 60 saved turns it never kept a text
  ending in "?" as a fact, so the rule has nothing to change there. Not tried
  in the app.

On the tuning sets (0.8B unless named; right action / fully right / links right):

| | bakery | offsite |
|---|---|---|
| 0.8B, the prompt before this tuning | 17 / 11 / 0 of 4 | 15 / 9 / 0 of 4 |
| 0.8B, the frozen prompt | 19 / 17 / 3 of 4 | 19 / 16 / 3 of 4 |
| 2B, the frozen prompt | 19 / 18 / 4 of 4 | not completed (storage ran out) |
| gpt-5.4-mini, the frozen prompt | 20 / 20 / 4 of 4 | 20 / 20 / 4 of 4 |

What real search showed, and what the prompt changes were:

- Search always returns six results. The right one comes first by a wide
  reranker margin: unrelated items score about -11.3 to -11.6, related ones
  -9.5 up to +10. Shown all six, the small model answered "the notebook
  doesn't have that" or linked to the wrong one. So the chat shows it at most
  three, none scored under -10, and the link step sees only the closest item.
- That cut-off is also the one miss all three models share on `allotment`:
  "When does the tap get switched back on?" found "The water is turned on…"
  first, but scored -10.7 to -11.2, so nothing was shown and the turn said
  the notebook had nothing. Paraphrase that far from the claim's wording
  falls under the line. It was not tuned away, the set being held out.
- 0.8B still sometimes says "the notebook doesn't have that" with the right
  single item in front of it (plot fees, on `allotment`), and took "What are
  you for?" as a lookup. 2B recorded "one for the list of unknowns: …" as a
  fact.
- The prompt now has 16 worked examples (it had 8), with the commonest kinds
  last: 0.8B leans on the last examples it reads. Labels say what to do ("look
  it up in the notebook") rather than describe the message. A structured
  answer (`{answered, reply}`) made lookups worse and was dropped.
- These are 20 messages a set. A difference of one or two is within what
  another 20 could reverse.

**What got worse: a turn is slower.** 0.8B went from about 3.5 s to 5.1 s a
turn, 2B from about 5.2 s to 7.7 s. WebLLM's own figures (`chattest.html#probe=1`,
saved as `chat-test/results/probe.*.json`) put it in reading the prompt: the
first step's prompt is 1,260 tokens with 16 examples (840 with 8), read at about
370 tokens a second on this Mac, so 3.4 s before a word of the reply; writing
its 30 or so tokens adds about 1.3 s. Search is under 0.1 s a turn. The JSON
grammar costs about 1.3 s once per load, then almost nothing. Fewer examples
would win back about a second at the risk of the accuracy above; not tried.

How the test was checked:

- Hiding the browser pane did not slow the model: the same probe, hidden and
  shown, gave the first step 4.8 s and 5.0 s and the same reading and writing
  rates. A hidden pane still reports the page as visible, so the test also
  records how long the page itself was hidden (`hidden_ms`).
- The word-matching that scores the text (`has`) failed no answer that was
  right: across every saved run, the one answer failed on wording alone was
  wrong.
- A leftover test server on port 4174 was serving the app's build folder,
  not the test's, so runs through it used whichever test page the app had
  last built. The server is started with `VINE_WEB_DIST=dist-test` now.
- In the app, in Claude's pane, before this tuning: the 0.4 GB model
  downloaded in under a minute; a question was answered from the context in
  6.3 s and a fact recorded in 5.6 s.

**Reranker** (`platform/rerank.ts`: `ms-marco-TinyBERT-L-2-v2` under
transformers.js, about 5 MB, reading search's first twenty results). On by
default. Measured in the browser on the current claims of a real context (79
claims, 20 questions written in other words than the claims; 3 of the 20 had
no matching current claim):

| | Right claim first | In the top three | Mean reciprocal rank | Median time a search |
|---|---|---|---|---|
| Search alone | 10 / 20 | 15 / 20 | 0.630 | 38 ms |
| With the reranker | 14 / 20 | 15 / 20 | 0.741 | 192 ms |

- The same questions in Node gave the same counts (10 and 14), for this model
  and for the larger `ms-marco-MiniLM-L-6-v2` (about 23 MB, slower), which is
  why the smaller one is used.
- On 30 short made-up claims and 14 questions the larger model made no clear
  difference (first 11 times against 10, top three 11 against 13). A reranker
  earns its place on longer, real claims.
- It can't find what search didn't return, and the 20 real questions were
  written by the agent that first ran them.

## What testing found, and what was done

- **Safari's storage error.** A broken store is now emptied and rebuilt from
  the change log, and the failed call is made once more (`worker.ts`,
  `recover`). The real error has not come back to prove it; the test forces
  one with the same message.
- **A change that fails part-way** (there are no transactions) marks the
  store broken, with the same rebuild. At most three rebuilds a session.
- **Saved files** go to two OPFS slots in turn. A slot the browser could not
  size once stopped vine starting; the newest slot that reads whole is used.
- **`thread`** sorted its replies by luck on the native build. It sorts them
  in the query now.
- **`review` took 17 s at 300 claims** on the native build and over a minute
  on WASM. Its "shaky" list now finds the contradicted claims once, first:
  0.2 s native, 0.8 s WASM.
- **WebRTC is not in workers.** See "How it fits together".
- **`scrollIntoView` returns a Promise in current Chromium.** An effect that
  returned it blanked the page (React called it as a cleanup).
- **A page's storage allowance is shared across ports of one host**, and
  follows free disk space: with the spike's models cached under another port,
  the app was allowed 0.2 GB. Set up says so before it downloads.
- **A background tab's page timers are slowed by the browser.** Tests driven
  from a background tab looked hung; vine itself (in the worker) kept time.

## Known problems

- **Saved files went missing three times on 1 Dec 2026, and the cause was not
  found.** In Claude's browser pane the two slot files of a profile
  (`vine-<profile>.a.json` and `.b.json`, at the root of the page's private
  file storage) were gone, once under a page that still held them open, while
  the `relate` folder beside them, the model caches and `localStorage` stayed.
  It happened on two ports of `localhost` in the same windows, each of which
  held a large model download on one of them, and each time after some idle
  minutes. Nothing in `apps/web` or the Relate WASM package removes a file.
  Not reproduced by: reloading, switching profile and back, restarting the
  server, or filling the page's own allowance with 2.5 GB of cache entries
  (the pane then dropped the oldest cache entries without an error, and left
  the files). It has not been seen in Safari or in Chrome itself, and was not
  looked for there. What was done about it: a third copy of the files is kept
  in IndexedDB and read when it is newer than both slots, the page asks the browser
  for persistent storage, and it says so when it starts with nothing saved in
  a browser that had saved something. Both were checked by removing a test
  profile's files by hand.
  A later look showed it is every file the page holds, not only the slots:
  a Relate store's folder was left with no files in it, and opening it then
  failed with "OPFS returned a length this engine cannot store", which stopped
  the app starting. A store that fails to open that way is now removed and
  built again from the change log (`platform/relate.ts`); that was checked on
  the store the loss had broken. Ten idle minutes with the pane hidden, and no
  download running, lost nothing.
  On 3 Dec 2026 a profile that had lost its files showed "put back from a
  spare copy" at every load and lost each change made since. The slot files
  were gone while the page held them open, and every write to them, also to
  ones opened again at load, answered 4294967292 (-4, "not found") instead of
  failing. The copy was written only after a slot write worked, so it stayed
  at the last save before the loss, and each load put that back. Now the copy
  is written at every save and used when it is newer than both slots, and a
  failed slot write opens the slot files again and tries once more
  (`persist.test.ts` loses the files the same way). The files going missing
  is still not explained; creating a file at the slot's name from another
  worker was enough for the next load to save to the slots again.

- **Two tabs can't link directly in Claude's pane.** It hides local addresses
  and nothing resolves them, so even a bare WebRTC loopback on one page fails
  there. Through TURN it works. In Chrome on one Mac (2 Dec 2026) two tabs
  linked directly in about 3.5 s and again 5.5 s after one reloaded; between
  two networks it has not been tested.
- **A join that can't connect** says so on both sides. The joining browser's
  error is vine's with the terminal advice put the browser's way
  (`platform/wording.ts`) and a button to the relay form; the browser that
  made the code shows a notice (vine's `join_blocked` event) until someone
  joins or it is dismissed. Checked in Chrome with the local addresses left
  out of the joining tab's descriptions; not across two networks.
- **A member who is found but can't be linked to** (a network that blocks
  direct links, and no relay) is named above the chat once two attempts have
  failed, with the way to the relay form, and marked in the people list.
  Checked in Chrome by leaving the local addresses out of one tab's
  descriptions on a network whose public addresses don't work for this: named
  on both sides after 43 s. A link that never fails but never connects either
  (no addresses at all on one side) is dropped as stale by the next hello
  before it counts as an attempt, so it is never named.
- **A TURN relay that works was not tested from the Settings form.** The
  check reports a relay that does not exist as "No answer".
- **The sentence model and its runtime are fetched from huggingface.co and
  jsdelivr** on first use (about 34 MB), then cached by the browser.
- Only items can be selected in the graph, not relationships. At phone width the panel's
  tabs scroll sideways in their drawer.
- **A hosted model with a key** works only where the provider speaks
  OpenAI's chat API and allows calls from a browser; an Anthropic-style API
  is not wired in. Chat with a model server was not tested against a real one.
- **Chat on Safari is untested.** The models in the browser need WebGPU.
- Not tested: a strict NAT, Firefox (not installed here), more than a few
  hundred changes, several contexts open at once beyond two.
- `apps/web` has its own `package.json` and is type-checked on its own
  (`npx tsc -p apps/web`), not by `npm run typecheck`.

## Run it

```bash
cd apps/web && npm install && cd ../..
node apps/web/build.mjs                                   # dist/
node apps/web/serve.mjs                                   # http://localhost:4173
npx vitest run --config apps/web/vitest.config.ts         # crypto, both ways
npx vitest run --config apps/web/vitest.wasm.config.ts    # the model on the WASM store
```

The self-running test (any browser; it reports to the test folder):

```bash
npx tsx apps/web/test-host.ts /tmp/vine-web-test          # a terminal host; writes join codes there
node apps/web/serve.mjs --test-dir /tmp/vine-web-test
open -a Safari http://localhost:4173/selftest.html        # then read /tmp/vine-web-test/report-safari.json
```

`embed-test.ts` compares the sentence model with vectors from the native
embedder (it needs an `embed-ref.json` made with `ModelEmbedder`).
`npm install` here takes about 500 MB, most of it transformers.js's Node parts.

## Publishing

`.github/workflows/web.yml` builds the page on every change to it, and from
`main` publishes it with GitHub Pages. A pull request only builds.

```bash
node apps/web/site.mjs                                    # dist-site/: the app and its worker, 15 MB
PORT=4175 VINE_WEB_DIST=dist-site node apps/web/serve.mjs --base /vine-context   # as Pages serves it, from a sub-path
```

Every address in the page is relative, so the folder works from any path. The
models are not in it: the sentence model, the reranker and a chat model are
downloaded from their own hosts when someone chooses them.

A browser keeps its contexts under the address the page was opened at. Moving
the page to another address later leaves them behind at the old one.
