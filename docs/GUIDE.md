# Using Vine Context

Day-to-day use, once the [setup](../README.md#setup-and-run) works. You talk to your agent in plain words; the tool names are given in brackets for reference.

Back to the [README](../README.md).

## Contents

- [Install](#install)
- [Do I need a TURN server?](#do-i-need-a-turn-server)
- [Where the views show](#where-the-views-show)
- [Share a context](#share-a-context)
- [Join codes](#join-codes)
- [If a join fails](#if-a-join-fails)
- [A chat's contexts](#a-chats-contexts)
- [Questions have threads](#questions-have-threads)
- [What a sync tells you](#what-a-sync-tells-you)
- [Undo and withdraw](#undo-and-withdraw)
- [Staying in sync](#staying-in-sync)
- [Removing someone](#removing-someone)
- [The Claude Code panel](#the-claude-code-panel)
- [Commands](#commands)
- [Settings](#settings)
- [The example story](#the-example-story)
- [Trying it with two identities on one machine](#trying-it-with-two-identities-on-one-machine)

## Install

The install commands are in the [README's quick start](../README.md#quick-start), and [what setup does](../README.md#what-setup-does) is listed there. It prints one line per result: `◆` done or already fine, `▲` worth a look, `■` failed, `○` skipped. Where a terminal can't draw those, and in a pipe or CI, each line starts with a word instead: `ok`, `note`, `FAIL`, `skip`, or `plan` in a dry run. What npm and your agent print is kept back: if one of them fails, setup says why in a line or two, and where it saved the full output.

Run it again at any time: it only fixes what's missing or broken. Its options are under [Settings](#settings). Once `vine` is installed, `vine setup` is the same command.

### The installer

The installer is [`scripts/install.sh`](../scripts/install.sh) on macOS and Linux, and [`scripts/install.ps1`](../scripts/install.ps1) on Windows. There are bundles for macOS and Linux, on arm64 and x64, and for Windows x64; each is about 87 to 97 MB to download and 235 MB unpacked. It checks the download's sha256 before unpacking, and it only replaces a bundle or a `vine` link that it made itself. To update, run it again: your contexts and identity stay as they are.

| Variable | What it does |
|---|---|
| `VINE_VERSION` | Installs this release (for example `0.2.4`) instead of the latest. |
| `VINE_BUNDLE` | Installs this local `.tar.gz` (`.zip` on Windows) instead of downloading. Its `.sha256` is checked when it lies beside it. |
| `VINE_HOME` | Where the bundle goes. Default: `~/.local/share/vine-context`, or `%LOCALAPPDATA%\vine-context` on Windows. |
| `VINE_BIN_DIR` | Where the `vine` link goes. Default: `~/.local/bin`. Not on Windows, where the bundle's own `bin` folder goes on the PATH. |
| `VINE_NO_PATH` | Set to `1` to leave your PATH alone. Otherwise the installer adds it to your user PATH on Windows, and on macOS and Linux offers to add a line to the profile your shell reads (`~/.zshrc`, `~/.bashrc`, `~/.bash_profile` or fish's `config.fish`). |
| `VINE_NO_SETUP` | Set to `1` to skip `vine setup`. |

In PowerShell, set one before the installer runs, for example `$env:VINE_VERSION = '0.2.4'`.

A `vine` installed earlier with npm may come first on your PATH. The installer says so when it does; remove that one with `npm uninstall -g vine-context`.

On Windows, updating replaces the bundle's folder, which fails while vine is running: close the agents that use it, and stop `vine up` if it runs, before you run the installer again. It says so and changes nothing when it can't. To remove it, delete `%LOCALAPPDATA%\vine-context` and take its `bin` folder out of your user PATH.

### Without piping a script

To read the installer before it runs, download it, read it, then run your copy. On macOS or Linux:

```bash
curl -fsSLO https://github.com/vine-context/vine-context/releases/latest/download/install.sh
less install.sh
sh install.sh
```

On Windows, in PowerShell (Windows blocks running a downloaded script by default, so `-ExecutionPolicy Bypass` allows this one run):

```powershell
Invoke-WebRequest -UseBasicParsing https://github.com/vine-context/vine-context/releases/latest/download/install.ps1 -OutFile install.ps1
notepad install.ps1
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Or skip the installer and do its steps yourself. Every [release](https://github.com/vine-context/vine-context/releases/latest) has one bundle per platform, named `vine-context-<platform>.tar.gz` (`darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`) or `vine-context-win32-x64.zip`, each with a `.sha256` beside it. A bundle holds vine, its dependencies and the Node it runs, so there is nothing else to fetch. On macOS or Linux:

```bash
p=darwin-arm64   # or darwin-x64, linux-x64, linux-arm64
curl -fsSLO https://github.com/vine-context/vine-context/releases/latest/download/vine-context-$p.tar.gz
curl -fsSLO https://github.com/vine-context/vine-context/releases/latest/download/vine-context-$p.tar.gz.sha256
shasum -a 256 -c vine-context-$p.tar.gz.sha256
mkdir -p ~/.local/share ~/.local/bin
tar -xzf vine-context-$p.tar.gz -C ~/.local/share
ln -s ~/.local/share/vine-context/bin/vine ~/.local/bin/vine
vine setup
```

On Windows, in PowerShell:

```powershell
$base = 'https://github.com/vine-context/vine-context/releases/latest/download'
Invoke-WebRequest -UseBasicParsing "$base/vine-context-win32-x64.zip" -OutFile vine-context-win32-x64.zip
Invoke-WebRequest -UseBasicParsing "$base/vine-context-win32-x64.zip.sha256" -OutFile vine-context-win32-x64.zip.sha256
(Get-FileHash vine-context-win32-x64.zip -Algorithm SHA256).Hash   # the same as the .sha256 file's, in capitals
Get-Content vine-context-win32-x64.zip.sha256
Expand-Archive vine-context-win32-x64.zip $env:LOCALAPPDATA
```

Then add `%LOCALAPPDATA%\vine-context\bin` to your PATH (Start, "Edit environment variables for your account", *Path*, *New*), open a new terminal, and run `vine setup`.

These put the bundle where the installer does, so running the installer later updates it. Download with `curl` or `Invoke-WebRequest`, as above, rather than a browser: a browser marks the file as downloaded from the internet, and the mark carries over to what you unpack. If macOS then refuses to load a file from the bundle, run `xattr -dr com.apple.quarantine ~/.local/share/vine-context`; if Windows warns before running `vine.cmd`, run `Get-ChildItem -Recurse $env:LOCALAPPDATA\vine-context | Unblock-File`.

### Install by hand

The same steps, one at a time. Install the `vine` command from npm (this needs Node 20 or later), or with [the installer](#the-installer) and `VINE_NO_SETUP=1`:

```bash
npm install -g vine-context
```

#### Install the plugin (recommended)

The plugin bundles the MCP server, two skills and the `/vine-context:join` command. It starts the server with the `vine` command you just installed.

**Claude Code:**

```bash
claude plugin marketplace add vine-context/vine-context
claude plugin install vine-context@vine-context
```

In Claude Code the plugin also adds a band above the prompt, a status line entry, toasts and a `/contexts` panel: see [The Claude Code panel](#the-claude-code-panel).

**Codex:** the same `plugin/` folder is a Codex plugin (skills and the MCP server). Codex has no plugin slash commands, so joining is the `join-context-graph` skill: paste the code.

```bash
codex plugin marketplace add vine-context/vine-context
codex plugin add vine-context@vine-context
```

#### Other MCP agents

Any agent that can start a local MCP server over stdio can use the tools without the plugin. The command it starts is `vine mcp`. `vine setup --agent other` prints it with the full path to `vine`, which a desktop app needs when it can't see your shell's PATH (`which vine` finds it; `where vine` on Windows).

Agents with a command for it:

| Agent | Run |
|---|---|
| Gemini CLI | `gemini mcp add -s user vine-context vine mcp` |
| GitHub Copilot CLI | `copilot mcp add vine-context -- vine mcp` |
| Grok CLI | `grok mcp add vine-context -- vine mcp` |
| opencode | `opencode mcp add --global vine-context -- vine mcp` |
| VS Code with Copilot | `code --add-mcp '{"name":"vine-context","type":"stdio","command":"vine","args":["mcp"]}'` |
| Claude Code, without the plugin | `claude mcp add vine-context -- vine mcp` |
| Codex, without the plugin | `codex mcp add vine-context -- vine mcp` |

If the agent can't start `vine` (opencode, for one, says it won't connect), `vine` isn't on the PATH it sees. Run `which vine` and use the full path it prints in place of `vine`. If it prints nothing, npm installed vine into a folder that isn't on your PATH: `npm prefix -g` shows that folder, and its `bin` folder (on Windows, the folder itself) belongs on your PATH. Or start vine through npx instead, with `npx -y vine-context mcp` as the command (`-y`, because npx otherwise stops to ask before it downloads, and an MCP server can't answer).

Agents with a settings file take this entry, then need a restart:

```json
{
  "mcpServers": {
    "vine-context": { "command": "vine", "args": ["mcp"] }
  }
}
```

| Agent | Where it goes |
|---|---|
| Cursor | `~/.cursor/mcp.json`. Add `"type": "stdio"` to the entry |
| Claude Desktop | Settings, Developer, *Edit Config* (`claude_desktop_config.json`). Quit and reopen Claude afterwards |
| Windsurf | In Cascade, *Open MCP config file* (`mcp_config.json`), then refresh |
| Zed | Settings, AI, MCP Servers, *Add Local Server*. In `settings.json` the key is `context_servers`, not `mcpServers` |

These follow each agent's own documentation as of November 2026. Vine is tested with Claude Code and Codex; if a line here is wrong for your agent, its MCP settings page has the current form, and the command to give it is still `vine mcp`.

Without the plugin there is no `/vine-context:join` command and no skills. The tools are the same, so say it in words: *"join this context: vine1_…"*.

ChatGPT (web and desktop), other assistants that only reach remote MCP servers, and phones can't connect yet.

#### Check your machine

```bash
vine doctor
```

### From source

To work on Vine Context itself, or to run it before a release:

```bash
git clone https://github.com/vine-context/vine-context && cd vine-context
npm install && npm run build && npm link
```

`npm link` installs the `vine` command from your clone. Versions and releases are in [RELEASING.md](RELEASING.md).

## Do I need a TURN server?

Probably not. Here is how two machines connect, and where TURN comes in.

1. **Directly, first.** Two members' machines find each other through public Nostr relays, which only pass the short handshake. Then they connect straight to each other, peer to peer.
2. **STUN finds the way.** Most machines sit behind a router (NAT) and don't know their public address. Vine asks two public STUN servers for it, so each side can tell the other where to connect. That's enough on most home and office networks.
3. **Some networks don't allow it.** A direct connection fails when the network blocks UDP, or when its NAT hands out a different public port for every destination ("symmetric" NAT). This is common on corporate networks, guest Wi-Fi, VPNs and phone hotspots.
4. **TURN relays the connection.** A TURN server sits on the public internet and passes the connection between the two machines. It only ever sees encrypted data: the link is encrypted end to end between the members, as it is without TURN.
5. **Only one machine in a pair needs one.** If either side has a TURN server, that pair can connect.
6. **You only need it when you can reach no member at all.** Changes are forwarded from member to member, so if you're linked to anyone in a context, everyone's changes still reach you.

**How you'll know.** `vine setup` and `vine doctor` check the network and say so when STUN gets no answer over UDP, or when the two STUN servers see different public ports. When members are found but can't be connected to, Vine says so in plain words, in the terminal, in `vine status` and in your agent's next sync notice:

> Found Sam's machine, but your networks wouldn't allow a direct connection. A TURN server can carry the connection… Run `vine turn set --provider cloudflare`.

**Setting one up.** Run `vine turn set --provider cloudflare`, or `vine setup --turn cloudflare` to do it as part of setup. Cloudflare Realtime TURN is free for the first 1,000 GB each month (then $0.05 per GB), and Vine's traffic is tiny. It runs on your own Cloudflare account: Vine ships no shared key. You choose one of two ways:

- **Let Vine create the key.** Make an API token with the *Realtime Admin* (or *Calls Write*) permission, and type your account id and the token, unseen. Vine creates a TURN key named after this machine and then forgets the token.
- **Create the key yourself** in the dashboard (Realtime → TURN Server), and type its id and secret, unseen.

The key's secret is kept only in the macOS Keychain, or the Linux secret service. It never goes in a file, a command line, a log or the output. When a connection needs TURN, the host uses the key to get short-lived credentials (12 hours) from Cloudflare. It keeps them in memory, and fetches new ones on the next connection once they're within an hour of expiry. The key never leaves your machine. On a machine with no keychain, `--store env` keeps nothing and reads `VINE_CLOUDFLARE_TURN_SECRET`; create the key yourself for that.

**Commands.**

- `vine turn set --provider cloudflare` sets up Cloudflare Realtime TURN with a key on your account (`--key-id ID` to paste a key you made, or `--account ID` to have Vine create one with an API token). `vine turn show` names the provider and says until when the current credentials are valid.
- `vine turn set turn.example.org --user sam` asks for the password in the terminal and keeps it in a file only you can read (`--store keychain` uses the macOS Keychain or the Linux secret service; `--store env` keeps nothing and reads `VINE_TURN_PASSWORD`). `--tcp` and `--tls` pick how the server is reached. On a network that blocks UDP, use `--tls` (port 443 if the server offers it, as Cloudflare's does), which looks like ordinary web traffic. A UDP setting is tried over TCP at the same time, on the same port. Before 0.5.0, `--tcp` and `--tls` were accepted but did nothing (only UDP was used); a setting made then starts working after the upgrade, with nothing to set again.
- `vine turn show`, `vine turn test` and `vine turn clear` show, check and remove it; `vine doctor` checks it too.
- It applies to every context on the machine from the next connection on, with nothing to restart. `vine status` and the contexts panel’s *Settings* tab (under *Connection*) say which links are direct and which are relayed.
- An agent can set the server and username (`turn_server`) but never takes the password: it's read from `VINE_TURN_PASSWORD`, or you run `vine turn set` yourself.

**STUN servers.** To find a route between two machines, Vine asks public STUN servers for each machine's public address: by default `stun.l.google.com:19302` and `stun.cloudflare.com:3478`. Those servers see your public IP address, nothing else. To use your own, or none, set `VINE_ICE` where vine runs (for Claude Code, in the environment it starts with), then stop each running context's host (`vine host stop --context NAME`) so it picks it up:

- `VINE_ICE=stun:stun.example.org:3478` uses only your STUN server.
- `VINE_ICE=stun:stun.example.org:3478,turn:user:pass@turn.example.org:3478` adds a TURN server too. `VINE_ICE` replaces both the default STUN servers and the `vine turn` setting, so a TURN server goes in the same list, with its password.
- `VINE_ICE=` (set but empty) uses no servers: machines connect only when they can reach each other directly, such as on the same network.

`vine turn show` says when `VINE_ICE` is in effect. There's no stored STUN setting: `vine turn set` only adds a TURN server alongside the default STUN servers.

## Where the views show

There are four views: the contexts panel, the graph explorer, a receipt (with *Undo*) after each write, and conflicts. The contexts panel holds everything about a context, connection details included (its *Settings* tab, which is where `console` opens). Agents that support MCP Apps show them in the chat.

| Agent | Views |
|---|---|
| Claude (Claude Code desktop and Claude desktop) | In the chat. The contexts panel can stay open beside it, and a receipt's *Explore graph* and *Open context* buttons open those panels |
| Codex app (in the ChatGPT desktop app) | In the chat, with a button to expand to full screen |
| Claude Code and Codex in a terminal, and other agents that can't show views | In your browser. Ask to see the context or the explorer and a tab opens by itself: the same views on 127.0.0.1, behind a one-time token |

**The panel opens once by itself.** The first time an agent starts Vine on a machine, the contexts panel opens in your browser, so you can see what Vine keeps. After that it opens only when you ask. The page works on that machine only, and while that agent session runs. It doesn't open in CI, over SSH, or on a Linux machine with no display. `VINE_NO_OPEN=1` stops Vine opening a browser at all; your agent then gives you the link when you ask for it.

## Share a context

1. **You:** create a context (*"start a context called incident-42"*) or say *"invite Sam to my context"*. Creating a context invites no one. Inviting someone asks what they may do (read and add, only read, or also invite), then gives you a join code, as a line to send:

   `Join my context graph: /vine-context:join vine1_…`

   Send it privately, to that one person. Others see you by your git name until you change it (*"set my name to …"*, or *Rename* by your name on the contexts panel’s *People* tab).
2. **Them:** run that command, or paste the code into their agent, while your machine is online (it answers the code). They are in straight away, with a full copy, and their agent gives them a briefing: what the context holds, the open questions, the conflicts, the latest.
3. **Everyone in the context is told** who joined, on their agent's next action: name, role, which invite, who let them in, key fingerprint, agent and version, operating system. The contexts panel's *People* tab shows the same. If it isn't who you expected, remove them (*"remove sam"*, or *Remove* on that tab).

From then on everyone works on their own copy, limited by their role. The role is contributor unless you say otherwise (*"invite Sam as a reader"*). Whatever anyone writes reaches the others the next time their machines are both online, directly or through any other member.

## Join codes

Each code is for one person's machine.

- Whoever uses it first is let in. Anyone else who uses it is turned away, and told to warn you that it may have leaked.
- There is no approval step: the single-use code is the credential, so send it privately.
- An unused code expires after 24 hours (*"invite Sam, valid for a week"* changes that).
- The contexts panel’s *People* tab and `sharing` (action `status`) list the invites. *Cancel*, or `manage_member` with `revoke_invite`, stops one working.
- A code isn't needed again. A joined context is on the member's machine, so *"use the incident-42 context"* brings it back in any later chat.

## If a join fails

| You see | Likely cause | Do this |
|---|---|---|
| "No answer. The person who invited you isn't online" | The inviter's machine is off, asleep or has no agent running; or the code expired (24 hours by default) or was cancelled; or one of you is on a network that blocks direct connections | Ask them to open their agent and check `vine status --context NAME`. Run `vine doctor` on both machines. If the network is the cause, try from another network, or from the [browser app](https://app.vine-context.org/). |
| The code was already used | Join codes are single-use | Ask for a new code. If you didn't use it, tell the sender it may have leaked. |
| `vine doctor` says "this network will likely need TURN" | UDP is blocked, or the network uses a strict (symmetric) NAT | See [Do I need a TURN server?](#do-i-need-a-turn-server) |
| Both of you are on the same machine (testing) | Unreachable STUN servers make a join about 3 seconds slower | Set `VINE_ICE=` (empty), stop the host (`vine host stop --context NAME`), and try again. |

## A chat's contexts

A chat usually uses one context, and keeps it when you reopen the chat. The choice is remembered on your machine under the chat's id (Claude Code's session id, or `VINE_CHAT`), with nothing written into your project.

- *"Use the incident-42 context"* (`use_context`) sets or switches it. A new name starts a new context.
- **A new context saves all claims and questions** from the chat, whatever the subject. To keep it to one topic: *"start a context called incident-42, only for the checkout slowdown"*.
- **Change it later** with *"keep this context to the checkout slowdown"* or *"save everything in this context"* (`update_context`, or ✎ in the panel). The topic syncs to every member, so their agents follow it too.
- *"Also use the infra context"* (`use_context` with mode `add`) adds another, and mode `remove` takes one out. With several, reads search them all, and the agent puts each write in the one whose topic fits.
- No context is chosen for you. A new chat has no context until you choose, so the agent asks before its first write.
- Pin contexts to a folder (`link_folder`; the 📌 on each context in the panel): new chats started in that folder, or below it, start with the pinned ones. That is kept on your machine too.
- *"Delete the old-draft context"* (`delete_context`) deletes this machine's copy for good, after you confirm it by name; other members keep theirs. In the panel it's under a context's **Settings**.
- *"Rename the incident-42 context to checkout-slowdown"* (`update_context` with `rename_to`) changes this machine's name for it; other members keep their own name for it.
- A context's **Settings** in the panel changes its name and what it saves, invites people and takes it offline.

## Questions have threads

Agents `reply` to a question with partial findings, ideas and follow-ups, and read the whole `thread` before adding to it. A reply never closes a question. When you give an answer, in the chat or with *Answer* in the panel, your agent records it as a claim that answers the question.

## What a sync tells you

When changes from others arrive, live or after you were offline, your agent is told what they mean for you:

- your claim was **replaced**, or your question **answered** or **replied to**;
- a **new conflict**: a claim contradicts another, yours first;
- **unsettled**: two current claims replace the same claim;
- a **possible overlap**: a new claim close to an existing one by someone else, with no link between them, for the agent to look at;
- what is simply **new**: a question someone asked, and a claim someone recorded.

You don't have to ask for it. In Claude Code and Codex the hook passes this to your agent beside your next prompt, and tells it you haven't seen any of it, so it relays the ones that matter as you work: new questions first, because someone is waiting on an answer, then the claims that bear on what you're doing. Other agents get the same news in front of their next vine tool result.

Nothing is linked automatically. The agent records `SUPPORTS`, `CONTRADICTS` or `REPLACES` with you.

## Undo and withdraw

A write stays on your machine for 10 seconds before it is sent. *Undo* on the receipt (or `withdraw`, which undoes instead of withdrawing while the write is still on your machine) removes it without trace in that time, so a slip such as personal details in the wrong chat never reaches anyone.

After that it can only be *withdrawn*, which keeps it in everyone's history.

## Staying in sync

- Sharing is on by default and survives restarts. *"Stop sharing"* takes a context offline until you share again. Your copy keeps working.
- Each context's host runs while an agent uses it. To keep contexts syncing without an agent open, and after a reboot, run `vine autostart on` (macOS only for now).
- `vine status --context <name>` shows the members, the live links to them, who is greeting at the signalling relays, and whether they are reachable.
- Two members stay connected to the relays to let others in, and everyone else leaves them once linked. If you have a machine that is always on, `vine greeter on --context <name>` puts it first in line, so other people's machines needn't stay. The relays then see that machine's IP address for as long as it greets. `vine greeter` shows who is greeting now, and `vine greeter off` takes yours back.

## Removing someone

Removing a member stops every other machine syncing with them and refuses their later changes, and the group moves to a new secret they don't have, so they can no longer find it. It can't take back the copy they already have.

## The Claude Code panel

In Claude Code the plugin adds to Claude Code's own interface:

- **A band above the prompt** in every chat: this chat's context, who is online, and the latest news (what others' changes meant for you, or the latest thing someone synced).
- **A status line entry, and a toast** when someone else's change or a sync digest arrives.
- **`/explorer`:** the context as a graph in your browser, with a key, a filter and a time slider. It updates by itself, and the panel's *Explorer ›* opens it too.
- **`/contexts`:** a panel beside the chat that updates by itself, with four tabs.

| Tab | What it shows |
|---|---|
| **Overview** | What needs you (conflicts, replies to your questions, open questions, being offline), what others' changes meant for you, and recent activity. *Catch me up* and *Save what this chat learned* ask your agent to do just that |
| **Questions** | Open, answered or yours, each with its thread. *Answer* hands your answer to your agent to record as a claim, and *Ask my agent to look into it* sets it to work |
| **Claims** | Current, yours, in conflict, or history. A conflict shows both sides with *Keep this one*, and *Neither: replace both* to record a new claim in place of the two. A claim opens with everything linked to it, and *Correct it* records a claim that replaces it |
| **People** | Who is in, what each has recorded and when they were last active; roles and *Remove* for admins; the join codes still waiting, with *Copy* and *Cancel*; *Invite someone*; *Go offline* and *Go online* |

Both lists filter by words, a person or an id.

*⇄ Contexts*, or the context's name in the band, opens the chat's contexts: each one's switch turns it on or off for the chat, and its 📌 pins it to the chat's folder. *+ Create new context* asks for a name and what it saves: *Save all claims and questions* (the default), or *Save only claims and questions about the topic* with a *Topic*. A context's **Details** show what it saves, your role, who made it, what it holds, whether it's syncing and where it's stored, with *Share* (a join code), *Go offline* or *Go online*, and *Delete from this machine*, which asks you to type its name first.

The panel never writes a claim or question itself: your agent does, from what you tell it. Its source is [`plugin/hooks/register.tsx`](../plugin/hooks/register.tsx), and `claude plugin test plugin` runs its tests.

## Commands

| Command | What it does |
|---|---|
| `vine setup` | Set the machine up, or repair it ([install](#install)); `npx vine-context@latest setup` before `vine` is installed |
| `vine demo` | Four members in one process replay the example, syncing peer to peer; `--join` lets your agent join as a fifth |
| `vine example [DIR]` | Copy the example Relate store to a folder, to open with Relate's own CLI |
| `vine mcp` | Run the MCP server (your agent starts this) |
| `vine hook session-start \| prompt` | What an agent's hook runs (the plugin starts this) |
| `vine host [stop]` | Run a context's host in the foreground, or stop it |
| `vine up` | Start the host of every context on this machine that is sharing |
| `vine ui` | Show the console and explorer in a browser |
| `vine doctor` | Check Node, Relate, WebRTC, the model, the data directory, the network (does it need TURN?) and the TURN server |
| `vine status --context <name>` | Members, live links and relay reachability for one context |
| `vine greeter [on \| off] --context <name>` | Put this machine forward to stay at the relays for members who arrive, take that back, or show who does |
| `vine whoami` | Your name and key |
| `vine turn set \| show \| test \| clear` | Set (`--provider cloudflare`, or a server of your own), show, check or remove a TURN server ([strict networks](#do-i-need-a-turn-server)) |
| `vine embedder add \| use \| show \| test \| remove` | Choose how search turns text into vectors: the model on this machine, or an embedding service ([Settings](#settings)) |
| `vine autostart on` | Keep contexts syncing after login (macOS) |

Every option and environment variable, with its default, is under [Settings](#settings).

## Settings

Everything works without settings. These change the defaults, and `vine --help` lists them too.

**Command options**

| Command | Options |
|---|---|
| `vine setup` | `--yes` takes the default answer to every question (secrets are still typed, unseen) · `--agent claude,codex` or `none` picks which agents get the plugin (default: those found); `none` also prints the settings for other agents · `--turn cloudflare` or `custom` sets up a TURN server too · `--json` prints the results as JSON · `--dry-run` runs only the read-only checks and prints what it would do |
| `vine demo` | `--pace SECONDS` between steps (default 3; `0` plays it all at once) · `--join` meets through the public Nostr relays and prints a join code for your own agent · `--port N` for the browser page · `--no-open` doesn't open the browser · `--verbose` |

**Environment variables**

| Variable | What it changes | Default |
|---|---|---|
| `VINE_USER` | Your name in contexts | The name you saved (`update_context`, or `vine setup`), else git's `user.name`, else your computer account's full name, else a made-up one |
| `VINE_DATA_DIR` | Where contexts live | `~/.local/share/vine-context` |
| `VINE_CONTEXT` | The context a new chat starts with when its folder has none linked | None: the agent asks |
| `VINE_NO_OPEN` | `1`: vine never opens a browser tab by itself (the panel on a machine's first chat, or a view your agent can't show) | Off: it opens one where there is a screen |
| `VINE_CHAT` | The chat's id, used to remember its context | Claude Code's or Codex's session id |
| `VINE_EMBEDDER` | How search turns text into vectors: `auto`, `hash` (words only), `bge-small`, `openai` or `ollama` (a service that speaks OpenAI's embeddings API; the text is sent there), or a profile saved with `vine embedder add` | What `vine embedder use` chose, else `auto`: `bge-small` when its package runs here, else `hash` |
| `VINE_RERANK` | `off` leaves search results in search's own order, without the reranker (a small model in the embedder package that reorders the first twenty results) | On, where the embedder package is installed |
| `VINE_EMBEDDER_MODEL`, `_BASE_URL`, `_DIMENSIONS`, `_API_KEY`, `_HEADERS`, `_AUTH_HEADER`, `_AUTH_SCHEME`, `_QUERY_PREFIX`, `_DOCUMENT_PREFIX`, `_BATCH` | Settings for `openai`, `ollama` or a profile, overriding the profile's. `OPENAI_API_KEY`, `OPENAI_BASE_URL` and `OLLAMA_HOST` are read too. A provider's key alone never turns a service on | The provider's defaults |
| `VINE_AUTO_SHARE` | `off`: new contexts don't sync until you share them | On |
| `VINE_NO_UPDATE_CHECK` | `1`: vine doesn't ask npm's registry (or GitHub, after the installer) whether a newer release is out | Off: it asks once a day, and tells your agent when one is |
| `VINE_HOOKS` | `quiet`: no reminder beside each prompt (the session briefing and others' news stay) · `off`: the hooks say nothing | On |
| `VINE_HOLD_MS` | How long a write waits on this machine, so Undo can remove it, before it is sent | `10000` (10 seconds) |
| `VINE_RELAYS` | Nostr relays members use to find each other, comma-separated | Five public relays |
| `VINE_GREETERS` | `off`: this machine stays connected to the relays, whoever else is greeting there | On: it leaves them when two others are there |
| `VINE_ICE` | STUN and TURN servers, comma-separated; replaces the defaults and the `vine turn` setting | Google's and Cloudflare's STUN |
| `VINE_TURN_PASSWORD` | The TURN server's password, when it was saved with `--store env` | None |
| `VINE_CLOUDFLARE_TURN_SECRET` | The Cloudflare TURN key's secret, when it was saved with `--store env` | None |

The other commands are listed under [Commands](#commands).

## The example story

`vine demo` replays the building of this project: four people, from 15 to 25 Nov 2026, each writing through their own host. The decisions, the changes of mind and the things that broke are the ones the project really went through; the cast is made up.

What to watch for in the story:

| When | What happens | What it shows |
|---|---|---|
| 15 to 17 Nov | Craigosaurus Rex's design, one machine that hosts the graph and is its only writer, is replaced by Craig's: every member keeps a full copy | A claim replaced by someone else, and two questions answered by it |
| 16 to 25 Nov | Craiginator's claim about the search embedder is replaced twice | A chain of `REPLACES`, and what was believed on any day |
| 17 Nov | Craigosaurus Rex withdraws his claim about model packs | Nothing is deleted: it stays in the history |
| 23 Nov | Craigslist re-reads the rules, which contradict the judging weights Craig recorded | A conflict nobody can settle yet, so it stays open |
| 25 Nov | Craig goes offline and asks a question from his own copy. The others find out why CI was blocked, disagree, and settle it | Writing while offline, and a conflict settled |
| 25 Nov | Craig comes back | His question reaches the others and is answered, and his agent is told what the morning's changes mean for him |
| 25 Nov | Craig replaces the example story with this one, and links what that decision rests on | A chain of `SUPPORTS` three steps deep, with one claim replaced since and one contested |

## Trying it with two identities on one machine

Each `VINE_DATA_DIR` is a separate person, so two MCP servers side by side can play both ends of a join:

```bash
claude mcp add vine-bob -e VINE_DATA_DIR="$HOME/.local/share/vine-bob" -e VINE_USER=bob -- vine mcp
```

To point an agent at a live replicated graph, run `vine demo` and use the `VINE_DATA_DIR=… vine mcp --context vine-entry` line it prints (that is Craig's copy), or run `vine demo --join` and give your agent the join code it prints at the end.
