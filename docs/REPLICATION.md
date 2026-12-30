# Replicated graphs: design

The sections below say what the code does, and why. Its known limits are
listed in section 10.

## 1. Goal

Every member of a shared graph keeps a full copy on their own machine and
knows every other member's machine. Whoever is online keeps everyone else in
step: if the person who made the graph is offline, the rest still sync with
each other, and anyone coming back catches up from whoever answers.

## 2. Decisions

| Decision | Consequence |
| --- | --- |
| **Claims and Questions is the only model.** There are no other model packs. | The changes are four fixed kinds, not arbitrary Cypher from a pack. |
| **Ids are UUIDs** (v7: time-ordered, 128-bit). | Two machines never make the same id, so the only unique key in the model can't clash. |
| **Machine clocks are assumed correct and in sync.** | Changes are ordered by their timestamp, ties broken by author key. No vector clocks for ordering. |
| **A member holds at most 30 links.** | Up to 21 members, every member connects to every other member: with 20 links a machine stops asking for more, which leaves room for whoever arrives. In a larger group, members forward changes to those they are not linked to. Contexts of 10 to 51 members were tested ([what was measured](MEASURED.md#how-many-members-can-share-one-context)). |
| **A new member downloads everything.** A snapshot plus what came after is a later optimisation, not built. | Simple, and slower for a large graph (section 5). |
| **Connections are kept alive** (section 8). | A silent relay drop, or sharing switched off, would otherwise stop the mesh without anyone noticing. |
| **A join code is answered only by the machine that made it.** | That machine must be online when the code is used; the newcomer is told to try again later otherwise. |
| **Every member, readers too, gets the full history.** | One kind of copy for everyone. |
| **A member is their machine's key; the name is just a label.** | Names can change freely (a `rename` change); everything records the key. |
| **Writes wait 10 seconds before leaving the machine; Undo works only in that time.** | Undo can truly remove something said by mistake (section 4.1). After that, only `withdraw`, which keeps the text in the history. |

## 3. Replicating changes instead of the database

Each machine keeps an **append-only log of signed changes**. The Relate
database is built from that log, and is never sent between machines.

- A write creates one change, signed by its author's key, applied locally at
  once (it works offline), and sent to whoever is connected.
- Syncing is swapping the changes the other side is missing. Two machines that
  hold the same changes always end up with the same graph, whatever order the
  changes arrived in.
- There is no "merge your diff" step. Disagreement between people (two claims
  that contradict) is data, shown by the conflicts view, not a merge error.

This works because the model only ever adds: a claim is never edited, a
correction is a new claim that `REPLACES` the old one, and a withdrawal marks a
claim as ended, keeping it in the history.

## 4. Changes

```text
{
  id:      UUIDv7            unique
  graph:   UUIDv7            the graph's id: the id of its `create` change
  kind:    "claim" | "question" | "reply" | "link" | "withdraw" | membership kinds (section 6)
  author:  Ed25519 public key (the member's identity)
  seq:     1, 2, 3 …         this author's own counter, no gaps
  lane?:   random label      only from a machine that fetched the graph again (section 5)
  at:      ISO time          when it was made (clocks assumed in sync)
  body:    the kind's fields (below)
  sig:     Ed25519 signature over everything above
  pqsig?:  ML-DSA-87 signature over the same: required once the graph holds a key for the author (section 6)
}
```

| Kind | Body | Applied as |
| --- | --- | --- |
| `claim` | `node` (`c_…`), `text`, `source?`, `about_from?`, `about_to?`, `supports[]`, `contradicts[]`, `replaces[]`, `answers[]` | Create the Claim node, then its links (each link waits for its target, below). |
| `question` | `node` (`q_…`), `text`, `about[]` | Create the Question node and its ABOUT links. |
| `reply` | `node` (`r_…`), `text`, `question` | Create the Reply node and its REPLIES_TO link (section 11). |
| `link` | `from`, `relation`, `to` | Create the link. If the same link already exists, keep the earlier one. |
| `withdraw` | `node`, `reason?` | Set `withdrawn_at/by/reason`. If it's already withdrawn, the earliest withdrawal wins. |

Every machine applies changes in one order: `at`, then the author's key, then
`seq` (`compareChanges` in `src/core/changes.ts`).

**Checking a change when it arrives:** the signature; that it belongs to this
graph; the author is a member
with a role that allows this kind at the change's `at` (section 6); the
fields fit the schema; for a withdrawal, the author is the target's author or
an admin. These checks depend only on the change and on facts that never
change (a node's author), so every machine reaches the same answer.

**What is checked only when the change is made**, not when it's applied:
"that claim is withdrawn, don't link to it", "that link already exists". These
depend on what a machine has seen so far, so re-checking them on arrival would
make machines disagree. A link made at the same moment as a withdrawal stays,
pointing at a withdrawn claim, which is how the history reads anyway.

**A change that arrives before what it refers to** (a link to a claim not yet
received) waits, and is applied when the target arrives. A tool's Cypher
would silently skip it (`MATCH` finds nothing), so the apply step doesn't use
the model's tool queries. It has its own small, idempotent apply functions, one
per kind (`src/core/graph.ts`).

**A membership change that arrives late**, dated before data this machine has
already applied (or while it holds a change it refused), makes the machine
build its store again from the log, so a write its author could not make at
that time ends up refused everywhere (`receiveNow` in `src/host/host.ts`).

**Authors:** nodes record the author's key. The name shown is the member's
current name, from the membership log. A member is one machine's key: the same
person on two machines is two members.

### 4.1 Undo and the send delay

Undo on the receipt is for "that shouldn't have gone in there", such as
personal details typed in the wrong chat. A withdrawal doesn't do that job:
it hides the claim from searches, but the text stays in the history on every
copy.

So a new change is **held on the author's machine for 10 seconds** before it
is sent to anyone:

- It is applied locally at once, so the author's agent sees it straight away.
- **Undo within the 10 seconds deletes it** from this machine. It never
  leaves, and nothing records that it existed.
- **A held write has no number yet.** It is numbered (`seq`), signed and added
  to the log only when it is released, so taking one back never leaves a gap
  in its author's numbers. Until then it is kept beside the log, in
  `held.json`.
- **What Undo does to the store** depends on the kind. A held claim, question
  or reply is just deleted: nothing from another machine can refer to it yet.
  A held link or withdrawal changed items that stay, so the store is built
  again from the log without it. When the agent asks to undo an item that
  something else already links to, it is told to withdraw it instead.
- After 10 seconds it's sent, and the receipt's button changes to
  *Withdraw*, which says that the text stays in the history.
- The receipt shows the countdown.
- Shutting down vine within the 10 seconds keeps the change and sends it on
  the next start.
- Membership changes are never held: they are signed and sent at once.
- Someone joining with a code gets the inviting machine's held writes too:
  they are released first.

10 seconds rather than 5, to leave time to read the receipt. It's one
setting (`VINE_HOLD_MS`).

**Embeddings** are made on each machine from the text, and are never sent.
Members may use different embedders (`VINE_EMBEDDER`): their searches can rank
the same claims differently, but the claims themselves are the same. A graph
opened with a different embedder from the one that made its vectors rebuilds
them locally.

## 5. Syncing

**What each side has:** because each author numbers their own changes 1, 2, 3
… with no gaps, a machine's state is one number per author. On connecting, both sides send that list. Each then sends the
changes the other is missing, in `seq` order per author, then the two stay
connected and forward each new change.

**A machine forwards changes it didn't write**, so a change reaches everyone
who is connected to anyone who has it. Each change is applied once (by `id`),
and resending is harmless.

**Joining:** a new member gets every change from the machine that made their
code (section 6). A snapshot (the Relate store's files plus the per-author
numbers it covers), then the changes made since, would be quicker for a large
graph; it isn't built.

**Fetching the graph again starts a new lane.** A machine that lost its copy
and uses its code again (section 6) can't know its own last number: another
member may hold later changes of its that the inviting machine never
received. If it carried on from what it was handed, it could give a new change
a number already taken, and members holding the older change would drop the
new one. So when the log it is handed already holds changes of its own, it
picks a random `lane`, kept in its `group.json`, and numbers its changes from
1 again inside it. A number counts within the author's lane, "what I have" has
one entry per author and lane, and the apply order breaks ties by author, then
lane, then number. A data folder restored from a backup can't be told apart
from the original, so that case isn't covered (section 10).

**A joined graph is a local graph.** `join_context` puts the copy on this
machine under the graph's own name, or `name-2`, `name-3` … if that name is
taken by a different graph, and from then on `use_context` switches to it like
any other. There is no separate tool for leaving: `delete_context` removes the
copy from this machine.

**Size:** a change was measured at 6.8 KB in the log on 7 Dec 2026, most of it
the post-quantum signature, so 100,000 changes is about 680 MB. Compacting the
log is out of scope.

## 6. Members and roles

Membership is changes in the same log, signed by an admin:

| Kind | Who can make it | Body |
| --- | --- | --- |
| `create` | the graph's creator (change 1 of the log) | graph name, the creator's key as the first admin |
| `add_member` | admin | key, name, role, the invite it used |
| `set_role` | admin | key, new role; when it lowers a role, a cutoff (below) |
| `remove_member` | admin | key, and a cutoff (below) |
| `rename` | the member themselves | new name |
| `describe` | admin | what the context is for (section 11) |
| `rekey` | admin | the hash of a new group secret, and the keys of the members it is for (section 7) |
| `pq_key` | the member | their ML-DSA-87 public key, signed with it, and the last change they had made in each lane: later ones need that key's signature. Not for a member whose key was set by `create` or `add_member` |

- A change is valid if its author was a member with a suitable role **at the
  change's `at`**. So a reader's writes are refused by every machine, and a
  removed member's later writes are refused everywhere.
- **A change's time is its author's word**, so a removed member could sign a
  change dated before their removal. To stop that, `remove_member`, and a
  `set_role` that lowers a role, carry a **cutoff**: the number of the last
  change of that member's, in each of their lanes, that the admin's machine
  held when it signed. A change by that member is refused on every machine,
  whenever it arrives, if it is dated at or before the removal, is numbered
  above the cutoff (or is in a lane the cutoff doesn't name), and needs more
  than the role they were left with. A demotion from admin to contributor
  therefore refuses a backdated `add_member`, and a backdated withdrawal of
  someone else's item, but keeps the member's own claims. The cutoff is in the
  signed change, so every machine applies the same one: nothing depends on
  the order changes arrive in.
  - *The cost:* what the member honestly wrote before the removal, but had not
    yet got to that admin, is refused too.
  - *Writes to the graph* (claims, replies, links, withdrawals) are cut by
    any admin's removal or demotion. They never change who is a member, so
    refusing them can't change whether the removal stands.
  - *Membership changes* are cut only by the **creator's** removals and
    demotions. A removed admin could otherwise "earlier" remove the admin who
    removed them, each change would refuse the other, and the times can't
    settle it because the one who lies picks theirs. The creator can't be
    removed or demoted, so nothing they sign is ever cut and their cutoffs
    are worked out first, from the changes alone. When another admin removes
    an admin, the removed one can still backdate a membership change, as
    before cutoffs; the creator removing or demoting them as well closes it.
  - *An admin is trusted to state the cutoff honestly.* One who states it low
    refuses more of the removed member's earlier work than they should. An
    admin could already withdraw any item.
  - *Older versions:* a removal with no cutoff (from vine 0.2.9 or earlier)
    cuts nothing, and those versions ignore the cutoff, so a context is only
    protected once every member's machine runs 0.2.10 or later.
  - *Not covered:* a current member can still date their own change in the
    past, so it appears in an earlier "as of" view. And a member's machine
    can sign two different changes with one number: each machine keeps the
    first it is sent. A removed member can use that to give a machine that
    has not yet heard of the removal a change under a number the admin
    already held, and that machine then differs from the rest.
- **Two admins disagreeing at the same time:** removal beats a role change;
  otherwise the later change wins. The graph's creator can't be removed or
  demoted, so a graph always has an admin.
- **Names:** a member renames themselves with a signed `rename`. A name
  already used by another member is refused when the change is made. If two
  members take the same name at once while apart, the earlier keeps it, and the
  later is shown with their key fingerprint after it until they rename.
- **Removal doesn't recall data.** A removed member keeps everything they
  already received. Every member's machine closes its link to them (sending
  the removal first, so their machine learns of it), refuses their key at the
  link handshake, and refuses their later changes; the join code they used
  stops working, and the group moves to a new secret they don't have
  (section 7). This is weaker than a single host that can cut access, and
  the README and `docs/HOW-IT-WORKS.md` say so.

**Invites:** a code is answered only by the machine that made it. That
machine checks the proof, writes `add_member`, and sends the newcomer the
group secret and the log. If it's offline, the join waits 30 seconds and the
newcomer is told that the person who invited them isn't online and to try
again later. Nothing retries on its own.

- **A code is for one machine.** The first machine to prove it is tied to it;
  any other machine is turned away and told the code may have leaked. Two
  machines using one code at the same moment are taken one at a time, so only
  one gets in.
- **The machine a code is tied to can use it again**, to fetch the whole graph
  again (for example after losing its copy). It then numbers its changes in a
  new lane (section 5).
- **Both ends must be on the current handshake.** A newcomer or an inviting
  machine on an older vine, whose proofs aren't tied to the connection
  (section 7), is told to update.
- **A member can't use up a code made for someone else:** an unused code is
  refused to a machine that is already in the graph, and stays good.

Considered and not chosen:
- **Any online admin can answer:** each invite's secret is sent, encrypted,
  to every admin. More moving parts, and more machines holding live secrets.
- **Join requests that wait:** the newcomer leaves a signed request in the
  room, and the maker accepts it when back. The newcomer still waits, so
  it adds little over retrying.

## 7. Finding each other

- Every member holds a **group secret**. From it they derive the Nostr room
  (like an invite room) where members arriving announce themselves and
  set up WebRTC with whoever is there: at most 30 links per machine. From
  then on the members they are linked to introduce them to the rest
  (section 7.1).
- Of two members, the one with the smaller key makes the offer. Each link
  starts with both sides proving the group secret (an HMAC over the other's
  nonce) and their keys (an Ed25519 signature, and an ML-DSA-87 signature
  with the key the graph holds for them, if it holds one). Only current members, by key
  from the membership log, are accepted. A member the other side hasn't heard
  of yet sends their `add_member` change with the proof.
- **The proof is tied to the connection.** The signature covers the other
  side's nonce and both ends' DTLS certificate fingerprints. Hellos and offers
  in the room aren't signed, so someone holding the group secret could
  connect to two members at once in each other's names and pass their frames
  along; each member signs the fingerprints of the connection it is really
  on, so a passed-on proof doesn't verify. For the same reason a hello or
  offer in a member's name never closes a proven link to that member: a new
  link replaces the old one only once it is proven. A machine on an older
  handshake can't link, and is reported as needing an update.
- **A link can fail on one side only**, and the connection itself doesn't
  always tell the other side. The side that lost it says so
  in the room, or through a member both are linked to (`gone`, naming the offer
  the link was made from), and both start again. Each offer has an id that its answer repeats, so an answer to an
  earlier try is never taken for the current one. A `gone` isn't signed either,
  so it never closes a proven link by itself: that link is pinged, and closed
  only if nothing comes back within three seconds.
- **The `v` in the handshake is the sync protocol number**, 3
  (`SYNC_PROTOCOL` in `src/core/versions.ts`). It says which machines can sync
  with each other, and changes only when a change to syncing breaks older
  machines. It is not the package version, which moves with every release:
  two machines on different releases sync as long as this number is the same.
- **On `remove_member` the group secret changes.** The removing admin's
  machine makes a new secret and logs a `rekey` change beside the removal,
  holding the secret's hash and the keys of the members it is for. The secret
  itself is never in the log: it is passed over proven links, to current
  members the `rekey` names or who joined after it, and a machine takes a
  secret only if its hash is the one the log's latest `rekey` holds. A secret
  the group changed to has a room name of its own, made from the secret, so
  someone with an earlier secret can't tell which topic the group now uses.
- **Members who were away** still hold the earlier secret. Two greeters
  (section 7.1) stay in the earlier secret's room, answering current members
  only, until they know every member holds the new one (they linked in the new
  room, sent the secret, acknowledged it, or say so in a beat) or 30 days
  pass. A member coming back is found
  there, syncs the log, is given the secret and moves. Until then a removed
  member can still read what is said in that room: who came back, and the
  network addresses offered to connect. They can't link, read changes, or
  cut a link.
- **Someone removed while they were away** is told when they come back. An
  admin's machine notes each removal it isn't sure was heard. Once every
  member has the new secret it stays in the earlier room for that person, up
  to 30 days from the removal, and sends nothing there unless they turn up.
  They prove their key as a member does, are sent the removal and the changes
  that show its author was an admin, and the link is closed: nothing else
  that happened since is sent, and nothing they send is taken. A removal
  counts as heard when their machine answers a ping sent after it, or says so
  itself: it does if another member's changes tell it first, as it leaves. The
  others are then told, over their links and on from member to member, so
  that they stop waiting too. They must
  meet the machine of an admin their own copy knows.
- **Two admins removing people while apart** each make a secret without
  knowing of the other's removal, so the later `rekey` names someone who has
  since turned out to be removed. Whenever the latest `rekey` names a
  non-member (or a graph made by an older vine has removals and no `rekey`), the
  admin who made it, or else the creator, changes the secret once more after
  a short wait (when their machine is next running). Every machine ends on
  the same one.
- **Bootstrapping:** a new member knows only the inviting machine at first,
  then gets the group secret and the member list in the log.

Considered and not chosen:
- **Sealing the new secret to each member's key in the log.** It needs keys
  that can encrypt (Ed25519 keys can't), and the links have to be trustworthy
  either way.

### 7.1 Greeters

A relay can't read anything, but it sees which IP addresses listen on one
topic, and for how long. So once members are linked, only two of them, the
**greeters**, stay at the relays to answer whoever arrives, and the rest
disconnect. The ranking is in `src/p2p/greeters.ts`, and what a machine does
with it in `src/p2p/mesh.ts` (`tend`).

- **Beats.** Every 30 seconds each machine sends a small beat over its links,
  signed with its Ed25519 key: its session, when it came online, the rooms it
  holds the secret of and those it is listening in, its relays, how many links
  it has, and whether it can greet, has volunteered, or is a browser tab.
  Machines pass on the beats of members a neighbour isn't linked to. Someone is
  online until 90 seconds after their last beat, or until a last beat says they
  are going.
- **The ranking.** There is no vote: every machine sorts the same beats the
  same way, and the top two that can reach the relays greet. Volunteers come
  first, then everyone else, then browser tabs; within those, the order is a
  hash of the graph's id, the (UTC) date and the member's key, so the job moves
  around daily. It is also the order in which others step up when a greeter
  goes. Machines that disagree for a moment make for an extra greeter.
- **Volunteering** (`vine greeter on`, or `sharing` with the action
  `volunteer`) suits a machine that is always on. It is kept in the context's
  `greeter.json` on that machine. A volunteer counts as one after 10 minutes
  online, so one that comes and goes doesn't keep swapping the job.
- **Leaving.** A machine leaves a room when, for 60 seconds, it hasn't been a
  greeter, has had two links, and has seen both greeters listening on a relay
  it uses too. It goes back at once with no links left or after a sleep, and
  within a minute if it can't see two greeters there.
- **A greeter that can't greet** is passed over for 10 minutes: one with no
  relay connected, or one that hears nothing from the other greeter there for
  two minutes, since a relay can take connections and pass nothing on.
- **Introductions.** A linked member passes on a hello, offer or answer
  (`carry`, `carried`) between two members it is linked to, or between a room
  and a member who isn't listening there. These are treated like the room's
  own messages, and trusted no more: the proof tied to the connection is what
  makes a link.
- **Someone the greeters can't connect to**, or have no room for, is named in
  their next beats, and the others try too. The same goes for a member whose
  vine is from before greeters: it sends no beats, stays at the relays, and
  is linked to everyone by ordinary room messages. The sync protocol number
  didn't change, since a link ignores frames it doesn't know.
- **Earlier rooms** have two greeters of their own, picked from those who hold
  that secret: someone who joined after a change never had the earlier one.
  Admins come first there, since only an admin's machine tells someone they
  were removed. In a room kept only for that, nobody says hello.
- **Room for arrivals.** A greeter with more than 26 links lets go of members
  who have at least 8. The last
  four places on any machine are only for members short of links: a machine
  with enough isn't given one, and is told so with `gone`, so its offer
  doesn't hold a place at its own end until it times out. An offer to someone
  who has since left the relays is dropped for the same reason.
- **A split** can't be ranked away, since neither half sees the other. Each
  half has its own two greeters, who meet in the room, and the halves join up
  again.

What it doesn't hide: a machine with no links knocks at the relays, so they
see its address for a minute or so. With one or two members online, both stay.
A machine with a live join code stays in that code's room. STUN servers see
each machine's address, and members linked directly see each other's.
`VINE_GREETERS=off` keeps a machine at the relays.

## 8. Keeping connections alive

What keeps the mesh connected, and makes a failure visible:

- Relays are pinged and replaced when they go silent, and
  reconnection never gives up (`src/p2p/nostr.ts`).
- Sharing is on by default and survives a restart; only
  `sharing` with the action `off` turns it off (`on` turns it back on).
- Member links are pinged every 15 seconds; one that says nothing
  for three pings is asked once more, then dropped after three more seconds
  and set up again through another member or the room: the pause may have been
  this machine's own. A link that
  never finishes connecting is dropped after 45 seconds, and a member whose
  links fail twice in a row is reported as unreachable, with advice about a
  TURN server (`src/p2p/mesh.ts`).
- **macOS only:** `vine autostart on` runs `vine up` at login, so a
  reboot doesn't take a member offline until someone opens an agent.
  Elsewhere it has to be added to the login scripts by hand.
- `status` gives each relay's and each member link's state (and
  whether a link is direct or relayed); the contexts panel's Settings tab shows
  which relays are connected and who is linked, so a silent failure is visible.
- Tests cover a machine that goes silent without closing anything, as
  after a sleep: a relay in `test/nostr.test.ts`, a member link in
  `test/replica.test.ts`.

## 9. Testing

| What | Where |
| --- | --- |
| Real WebRTC between hosts in one process, with in-process signalling: join, sync both ways, Undo in the hold, offline catch-up, members syncing while the creator is away, roles and removal everywhere, three copies converging, the sync digest, sharing kept across a restart, one code for one machine, held writes surviving a restart, a silent link dropped by its pings and set up again, the group secret changing on removal (the old room falls silent, a member who was away is given the new secret, a wrong secret is ignored, two admins apart end on one secret), someone removed while offline or silent told when they are back and sent nothing else, a new lane after fetching the graph again | `test/replica.test.ts` |
| A handshake passed along by someone in the middle who holds the group secret is refused | `test/handshake.test.ts` |
| Applying in any order: a link or withdrawal that arrives before its claim, two withdrawals of one item, a change applied twice | `test/temporal-claims.test.ts` |
| Membership in any order: removal against a role change, two role changes, a removed admin's later changes, the creator, two members taking one name. Backdated changes: a removed member's write and new lane, two admins removing at once, a removed admin's backdated and later-dated removals of their remover, removal by an admin who is not the creator, a demotion, a member added back | `test/members.test.ts` |
| Forged backdated changes from a removed member, sent to two machines in different orders, are refused by both, and again after a rebuild | `test/replica.test.ts` |
| A link that fails on one side only is set up again within seconds, a member whose first hellos were ignored is linked once the log names them, a new offer is answered afresh, and a forged `gone` leaves a proven link alone | `test/relink.test.ts` |
| A relay that stops answering, and one that keeps dropping | `test/nostr.test.ts` |
| A member who is found but can't be connected to | `test/unreachable.test.ts` |
| Who counts as online, the ranking, volunteers | `test/greeters.test.ts`, `test/presence.test.ts` |
| Introductions, an older vine, a greeter that can't connect or is full | `test/introduce.test.ts` |
| Leaving the relays and coming back: greeters stopping, a sleep, a split, relays that pass nothing on, earlier rooms, a group larger than one machine links to | `test/relays.test.ts` |
| The real public relays, with the built CLI: three members, the creator offline | `scripts/relay-check.mjs` (run by hand, not in CI) |

The run of many replicas with random writes and random disconnects is
`scripts/bench-churn.ts` (`npm run bench:churn`, run by hand, not in CI); its
results are in [MEASURED.md](MEASURED.md).

## 10. Known limits

- **A removed member can still listen in the earlier room for a while**
  (section 7): until every member has the new secret, or 30 days. What they
  can read there is who came back and the network addresses offered.
- **Someone removed while away may not hear of it** (section 7): if no
  admin's machine is online when they are within 30 days, theirs just finds
  nobody to sync with.
- **A restored data folder can reuse a number.** A machine that goes back to
  an old copy of its data folder (a backup) looks the same as before, so it
  gets no new lane (section 5) and can give a change a number other members
  already hold a different change for. They keep the one they have.
- **Older vines can't link.** Only the current handshake (sync protocol 3) is
  accepted: accepting an older one would leave it open to being passed
  along. Members on an older vine have to update.
- **A join isn't retried.** While the inviting machine is offline, the
  newcomer's agent is told to ask the person to try again later.
- **Autostart is macOS only** (section 8).

- **Two members can keep others out** by volunteering, saying they are
  listening, and ignoring whoever arrives. `status` names the greeters, and
  removing one ends it.

## 11. Contexts, descriptions and the sync digest

- **Contexts.** What people and agents see calls each graph a *context*
  (context graph); the code says graph. Tools: `context_info`,
  `use_context`, `join_context`, `link_folder`, `share_context`,
  `open_view`, `recent` (with `activity`), `update_context`.
- **A chat's contexts.** A chat usually has one context and may add more
  (`use_context` with mode `add` or `remove`). The set
  and the write context are remembered in the data folder's `links.json`
  under the chat's id (`VINE_CHAT`, else `CLAUDE_CODE_SESSION_ID`), so a
  reopened chat gets them back. A new chat starts with its folder's linked
  contexts (the same file), else the one the CLI names, else none: there's no
  default. Contexts are found by id, then name. With one context the tools
  have no `context` argument; with several, reads run on all of them, labelling
  each row, and writes go to the context named or else the write context, the
  tools' descriptions listing what each is for. See `src/mcp/links.ts`.
- **Descriptions** are a membership-style change, `describe`, made by an
  admin; the latest one counts, and the create change may carry the first.
- **Replies** (`reply`, a `Reply` node with `REPLIES_TO` to its question) are
  a data change of their own, applied like a question; a reply waiting for its
  question is pending like a link. Replies never answer: a claim with
  `ANSWERS` does. `thread` reads a question with its replies and answers, and
  the digest tells a question's author about replies.
- **The sync digest** (`src/host/digest.ts`): after changes from other members
  are applied, the host works out what they mean for its person (claims of
  theirs replaced, questions answered or replied to, new conflicts, two current claims
  replacing one, possible overlaps with no link between them) and sends the
  lines to its sessions as `News:` and to the mod's feed. A possible overlap
  is a search hit by another author sharing at least 3 content words and 40%
  of the shorter text's. Nothing is linked automatically.
- **Joining** returns a briefing (what the context holds, open questions,
  conflicts, latest), since everything in it is new to the joiner.
