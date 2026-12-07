# A worked example from a real incident: GitLab.com, 31 Jan 2017

The main example in this repo is this project's own build. This second one takes an incident from the public record and writes it down as claims and questions, to show how the model holds work Vine had no part in.

It is a worked example, not a finding. We read two finished accounts, wrote the claims and chose the links by hand, so the queries below return what we put in. Nothing here shows that Vine would have helped on the night.

Back to the [README](../README.md).

## The incident

On 31 Jan 2017 an engineer at GitLab, resyncing a database replica late at night, removed the data directory of the primary by mistake. When the team went to restore, the daily backups were not there. GitLab.com was down for about 18 hours and lost about six hours of database data. GitLab published its notes from the night the next day, and a postmortem ten days later:

- [GitLab.com database incident](https://about.gitlab.com/blog/gitlab-dot-com-database-incident/), 1 Feb 2017
- [Postmortem of database outage of January 31](https://about.gitlab.com/blog/postmortem-of-database-outage-of-january-31/), 10 Feb 2017

## What is GitLab's and what is ours

- **GitLab's:** every fact, restated in our words, and every time the posts give. Each claim's `source` names the post and section it comes from.
- **Ours:** putting the facts in a Vine context. GitLab did not use Vine.
- **Ours:** the five names the claims are recorded under. The notes name *team-member-1* and *team-member-2*. The other three are the documents the facts come from: *Procedures* (what the setup assumed beforehand, as the postmortem describes it), *Incident notes* and *Postmortem*.
- **Ours:** which fact supports, replaces or contradicts which.
- **Ours:** the minute of the steps the posts leave untimed. They are placed in the posts' order between the timed ones, and marked `~` in [`src/demo/gitlab-outage.ts`](../src/demo/gitlab-outage.ts). The postmortem's claims are all dated 10 Feb, with no real time of day.

The store holds 32 claims, 2 questions and 1 reply.

## Open it

```bash
npx vine-context example --real /tmp/gitlab-outage
```

From a clone, without installing anything: `cp -R examples/real-case/graphs/gitlab-outage /tmp/gitlab-outage`. Query the copy, because Relate rewrites a store's files when it opens one.

## What the queries return

### A claim that is still current after its support was replaced

The database servers had no disk snapshots because the other backups were taken to be enough. In the graph that claim rests on one piece of evidence, the daily `pg_dump`. At 23:45 team-member-2 replaced the `pg_dump` claim: the files were a few bytes each and the bucket was empty. From that minute the graph holds a claim that is still current and whose only support is gone.

```bash
relate -d /tmp/gitlab-outage --mode table "WITH datetime('2017-01-31T23:50:00Z') AS T MATCH (e:Claim)-[s:SUPPORTS]->(d:Claim) WHERE s.recorded_at <= T AND d.recorded_at <= T AND NOT EXISTS { MATCH (:Claim)-[r:REPLACES]->(d) WHERE r.recorded_at <= T } MATCH (n:Claim)-[r:REPLACES]->(e) WHERE r.recorded_at <= T RETURN d.text AS still_believed, e.text AS rested_on, n.recorded_by AS replaced_by, n.text AS with"
```

One row comes back. Set the time to `2017-01-31T23:40:00Z` and none does. The row is there because we linked the `pg_dump` claim as support for "the backups in place are enough". The postmortem says the same thing in prose among its root causes; the graph did not discover it. Agents get this kind of row from the `review` tool, without writing a query.

### Claims that were replaced, and by whom

At about 23:10 the engineer believed `pg_basebackup` was hanging because of the replica's data directory. That belief is what the removal rests on. The postmortem replaced it: `pg_basebackup` waits without output until the primary starts sending data, and neither the runbooks nor its documentation said so.

```bash
relate -d /tmp/gitlab-outage --mode table "MATCH (n:Claim)-[r:REPLACES]->(o:Claim) RETURN o.recorded_by AS theirs, o.text AS was, n.recorded_by AS replaced_by, toString(r.recorded_at) AS at ORDER BY r.recorded_at"
```

Eight claims were replaced, seven of them by someone other than their author.

### Two current claims that contradict each other

The notes say data created between 17:20 and 23:25 UTC was lost. The postmortem's introduction says 17:20 to 00:00, and its section on data loss says 17:20 to 23:30. Both of the postmortem's statements are current and they cannot both be true. We noticed this while reading the posts, and recorded it as a `CONTRADICTS` link.

```bash
relate -d /tmp/gitlab-outage --mode table "MATCH (a:Claim)-[:CONTRADICTS]->(b:Claim) WHERE NOT EXISTS { MATCH (:Claim)-[:REPLACES]->(a) } AND NOT EXISTS { MATCH (:Claim)-[:REPLACES]->(b) } RETURN a.text AS claim, b.text AS against"
```

## What the team believed at 23:00

Twenty-seven minutes before the removal, every one of the four procedures was still believed to work:

```bash
relate -d /tmp/gitlab-outage --mode table "WITH datetime('2017-01-31T23:00:00Z') AS T MATCH (c:Claim) WHERE c.recorded_at <= T AND NOT EXISTS { MATCH (:Claim)-[r:REPLACES]->(c) WHERE r.recorded_at <= T } RETURN c.recorded_by AS who, c.text AS believed ORDER BY c.recorded_at"
```

Change the time to `2017-01-31T23:50:00Z` and two of the four are gone.

## What this does not show

- **No test.** Nobody used Vine during this incident, and no agent recorded or answered anything. The store was written by one script from a file of claims we wrote.
- **Hindsight.** The claims were written from two finished accounts, so the graph is tidier than anything a team would record at midnight during an outage. Whether a team under that pressure would have recorded the `pg_dump` claim, and linked it, is not tested here.
- **Our links.** A different reader could link the facts differently. The first query's row depends on our reading that "the other backups are enough" rested on the `pg_dump`, which the postmortem's wording supports and does not state as a link.
- **No sync.** It shows the model and the queries, and nothing about members syncing.

## Rebuild it

```bash
npm run examples:real
```

This rewrites `examples/real-case` from [`src/demo/gitlab-outage.ts`](../src/demo/gitlab-outage.ts), with new keys and ids. The signed change log is at [`examples/real-case/hosts/gitlab-outage/changes.jsonl`](../examples/real-case/hosts/gitlab-outage/changes.jsonl).
