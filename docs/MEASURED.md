# What was measured

Three measurements. The first two you can rerun from a clone of this repo; the third needs a server. Each section says what was run, what came out, and what the number does not show.

Back to the [README](../README.md).

## Do copies end up the same?

This is the claim the project rests on: members who come and go, and write while they are apart, all end up holding the same graph.

```bash
npm run bench:churn -- --runs 100
```

Each run is a process of its own, which starts five hosts. They join with real join codes and link over real WebRTC data channels, and they find each other on an in-process bus, so no network is needed. Then, for twelve rounds, each member may go offline or come back, and each writes one to three changes to its own copy from what it can see there: claims that support, contradict or replace others, questions, replies, links and withdrawals. Nobody waits for anybody. At the end everyone comes back, and the run passes if all five change logs hold the same changes and all five Relate graphs are identical: the same nodes and relationships with the same properties, and the same answers from `beliefs`, `open_questions` and `conflicts`.

| | |
|---|---|
| Runs | 100 |
| Runs where all five copies ended identical | **100** |
| Changes written | 11,954, of which 5,741 while their author was offline |
| Times a member went offline or came back | 1,864 |
| Writes a copy refused | 39 |
| Time from everyone coming back to every copy agreeing | median 2.9 s, 95th percentile 6.0 s, longest 53.9 s |

Run on 7 Dec 2026 with vine 0.3.2 on a Mac (macOS, arm64, Node 22.17) with seed 1. One run took 53.9 s to agree; the other 99 took 8.4 s or less. An earlier run of the same measurement, on 27 Nov before the sync protocol changed and signatures became post-quantum, had a median of 1.8 s and a longest of 5.1 s. The full results are in [`measured/churn.json`](measured/churn.json).

**What it does not show.** The five hosts share one machine and one clock, and their links never cross a real network, so this says nothing about NAT, relays or slow links. This used five members; [larger groups](#how-many-members-can-share-one-context) were measured separately. With all 100 runs inside one process, new members cannot connect for a while after about 80 of them. No copies differ, and it does not happen with a process for each run, which is how hosts run, but what a host does after thousands of links in one lifetime has not been looked into. The writes are random, not a team's real work.

## What can one person answer alone?

The example story has four people, and each saw only part of it. The measurement takes 18 questions a teammate would ask, such as *Can a judge install it from npm with one command today?* and *Why did CI never start on pull request 33?* Each has one right answer, and the questions name the claims the answers rest on ([`scripts/recall-questions.ts`](../scripts/recall-questions.ts)).

```bash
npm run bench:recall
```

For each person, the script takes only the changes that person signed, from the example's change log. A question is **right** when their own notes hold what the right answer rests on. It is **out of date** when they hold a claim that was true once and that someone else has since replaced, so their notes point at a wrong answer. Otherwise they **can't tell**. For the shared graph, the same test is run on what the vine tools (`beliefs`, `open_questions`, `conflicts`) return from the example's Relate store.

| From | Right | Out of date | Can't tell |
|---|---|---|---|
| Craig's own notes | 8 | 1 | 9 |
| Craigslist's own notes | 2 | 2 | 14 |
| Craigosaurus Rex's own notes | 1 | 5 | 12 |
| Craiginator's own notes | 6 | 0 | 12 |
| The shared graph | 18 | 0 | 0 |

The full results are in [`measured/recall.json`](measured/recall.json). The best any one person can do alone is 8 of 18, and between them they hold 8 answers that are out of date. Of the nine times in the story that a claim was replaced or contradicted, six were by someone other than the claim's author: corrections that a memory kept by one person's agent would never receive.

**What it does not show.** No model answered anything here: the table is worked out from who wrote what, so it says what each person's notes *could* support, not what an agent would actually say. The story was written to show the features, with made-up people, so the split of who knows what is ours, not a real team's. That the shared graph holds every answer is true by construction. What the run checks is that the store really returns them, with nothing out of date in the current view.

**Asking a model.** `npm run bench:recall -- --ask` gives the same notes to a Claude model through the `claude` command (which must be logged in), once for each person and once for the shared graph, and marks its answers against the key. No result from it is reported here.

## How many members can share one context?

One context, with members joined one by one using real join codes, until the test ran out of invites.

Each member was its own `vine mcp` process with its own data folder and identity, driven through the MCP server as an agent drives it. The members ran in up to eight pods on one server (Xeon E5-2660 v3, Linux x64, Node 22). They found each other through the public Nostr relays and linked over real WebRTC data channels. A watcher in each pod stamped every change as it landed in that member's change log, so delivery is timed from sending to stored on the other member's disk.

| Members | All joined | Links per member | One write reaches everyone (median / slowest) | Every copy complete under load |
|---|---|---|---|---|
| 10 | 10 of 10 | 9 of 9 | 49 ms / 148 ms | yes |
| 20 | 20 of 20 | 19 of 19 | 49 ms / 59 ms | yes |
| 30 | 30 of 30 | 29 of 29 | 58 ms / 90 ms | yes |
| 40 | 40 of 40 | 2 to 30 | 93 ms / 392 ms | yes |
| 51 | 51 of 51 | 4 to 30 | 166 ms / 618 ms | yes |

- **Joining** took 3.5 to 6 s per member up to 40 members, and up to 12 s at 51.
- **Past 31 members** a member no longer links to everyone, because a member holds at most 30 links. Changes still reached everyone, because members forward them.
- **51 is where the test stopped.** One admin may hold 50 live invites, and the run asked for 60 members.
- **Memory and disk:** a host used 170 to 300 MB of memory, and a change takes 6.8 KB in the log.

Run on 7 Dec 2026 with vine 0.3.1 from npm. The results are in [`measured/scale`](measured/scale); `scale-60-hash.json` is the 51-member run.

**What it does not show.** Every member ran on one server, so this measures Vine and that machine's CPU, not the internet between real members. Search used the word-matching embedder, not the default sentence model, and the hold before sending (Undo) was set to 0. The contexts were small: joining one that already held 2,000 claims failed at the 30-second join timeout. The scripts that ran it are not in this repo, so it cannot be rerun from a clone.
