// A second example, from a real incident: the GitLab.com database outage of
// 31 Jan 2017, as GitLab told it in two public posts.
//
//   [1] the notes kept during the incident, published on 1 Feb 2017
//       https://about.gitlab.com/blog/gitlab-dot-com-database-incident/
//   [2] the postmortem, published on 10 Feb 2017
//       https://about.gitlab.com/blog/postmortem-of-database-outage-of-january-31/
//
// What is GitLab's: every fact, in our words, and every time the posts give.
// What is ours: putting the facts in a Vine context; the five names they are
// recorded under (the posts name team-member-1 and team-member-2; the other
// three are the documents the facts come from); which fact supports, replaces
// or contradicts which; and the minute of the steps the posts leave untimed,
// which are placed in the posts' order between the timed ones (marked ~ below).
// GitLab did not use Vine.
//
// What it shows: the standing choice to do without disk snapshots rested on
// the daily pg_dump, and the graph shows that support gone at 23:45 on the
// night, ten days before the postmortem named it as a cause. The belief behind
// the fatal command is replaced by the postmortem. And the postmortem gives
// two different ends for the data-loss window, a conflict nobody settled.
//
// `npm run examples:real` writes it, backdated, into examples/real-case.

export const REAL_NAME = "gitlab-outage";
export const REAL_DESCRIPTION = "The GitLab.com database outage of 31 Jan 2017, from GitLab's two public posts: what was assumed before, what was believed on the night, and what the postmortem found";

const S1 = "https://about.gitlab.com/blog/gitlab-dot-com-database-incident/";
const S2 = "https://about.gitlab.com/blog/postmortem-of-database-outage-of-january-31/";

export type RealName = "Procedures" | "team-member-1" | "team-member-2" | "Incident notes" | "Postmortem";

/** The names facts are recorded under, in joining order. The first creates the context. */
export const REAL_CAST: { name: RealName; dir: string; agent: string; platform: string; role: string }[] = [
  { name: "Procedures", dir: "procedures", agent: "none", platform: "document", role: "what the setup assumed before the incident, as the postmortem describes it" },
  { name: "team-member-1", dir: "tm1", agent: "none", platform: "person", role: "the engineer working on the database that night, as the notes name him" },
  { name: "team-member-2", dir: "tm2", agent: "none", platform: "person", role: "the engineer who looked for the backups, as the notes name him" },
  { name: "Incident notes", dir: "notes", agent: "none", platform: "document", role: "the notes kept during the incident, published on 1 Feb 2017" },
  { name: "Postmortem", dir: "postmortem", agent: "none", platform: "document", role: "the postmortem published on 10 Feb 2017" },
];
export const REAL_CREATOR: RealName = "Procedures";

export interface RealStep {
  who: RealName;
  /** When it is recorded, UTC. */
  at: string;
  tool: string;
  /** Tool arguments. A string "@name" (alone or in a list) is the id of the step saved as `name`. */
  args: Record<string, unknown>;
  as?: string;
}

/** Before the first step. The posts give no such moment: the context has to start somewhere. */
export const REAL_CREATED = "2017-01-31T16:50:00.000Z";
export const REAL_JOINED = "2017-01-31T16:55:00.000Z";

const jan = (hhmm: string) => `2017-01-31T${hhmm}:00.000Z`;
const feb1 = (hhmm: string) => `2017-02-01T${hhmm}:00.000Z`;
/** The postmortem's day. The post gives no time of day. */
const feb10 = (hhmm: string) => `2017-02-10T${hhmm}:00.000Z`;

const P = "Procedures", A = "team-member-1", B = "team-member-2", N = "Incident notes", M = "Postmortem";

export const REAL_STEPS: RealStep[] = [
  // Before: what the setup relied on. [2], "Broken recovery procedures" and the root causes.
  {
    who: P, at: jan("17:00"), tool: "add_claim", as: "enough",
    args: { text: "The backup procedures in place are enough for the GitLab.com database, so Azure disk snapshots are not enabled on the database servers", source: `${S2} (root cause analysis)` },
  },
  {
    who: P, at: jan("17:01"), tool: "add_claim", as: "dump",
    args: { text: "A pg_dump of the GitLab.com database runs once every 24 hours and is uploaded to S3", source: `${S2} (Broken recovery procedures)`, supports: ["@enough"] },
  },
  {
    who: P, at: jan("17:02"), tool: "add_claim", as: "lvm",
    args: { text: "LVM snapshots of the production database are taken once every 24 hours and loaded into staging. They are for testing, not for disaster recovery", source: `${S2} (Broken recovery procedures)` },
  },
  {
    who: P, at: jan("17:03"), tool: "add_claim", as: "standby",
    args: { text: "The secondary database, db2, is a hot standby that replicates from the primary, db1. If db1 fails, GitLab.com can fail over to db2", source: `${S2} (Database setup)` },
  },

  // The night of 31 Jan. Times are the notes' [1] unless marked ~.
  {
    who: A, at: jan("17:20"), tool: "add_claim", as: "snapshot",
    args: { text: "Took an LVM snapshot of the production database by hand at about 17:20 UTC and loaded it into staging, to test a database load-balancing plan", source: `${S2} (Timeline); ${S1}`, about_from: "2017-01-31", about_to: "2017-01-31" },
  },
  {
    who: A, at: jan("18:00"), tool: "add_claim", as: "spam",
    args: { text: "Database load is rising because spammers are creating snippets", source: `${S1} (First incident)` },
  },
  {
    who: A, at: jan("22:00"), tool: "add_claim", as: "lag",
    args: { text: "Paged: replication to db2 has fallen about 4 GB behind, because the spike in writes was not processed in time", source: `${S1} (Second incident)` },
  },
  {
    // ~
    who: A, at: jan("22:15"), tool: "add_claim", as: "wal",
    args: { text: "db2 cannot catch up: db1 has already removed write-ahead log segments db2 still needs, and there is no WAL archiving. db2 has to be resynced by hand: empty its data directory, then run pg_basebackup", source: `${S2} (Timeline)` },
  },
  {
    // ~
    who: A, at: jan("22:25"), tool: "add_claim", as: "wiped2",
    args: { text: "Wiped db2's data directory so it can be resynced cleanly from db1", source: `${S1} (Second incident)` },
  },
  { who: A, at: jan("22:26"), tool: "link", args: { from: "@wal", relation: "SUPPORTS", to: "@wiped2" } },
  {
    // ~
    who: A, at: jan("22:40"), tool: "add_claim", as: "senders",
    args: { text: "pg_basebackup hangs with no output. After a few tries it reports that db1 allows too few replication connections (max_wal_senders)", source: `${S2} (Timeline)` },
  },
  {
    // ~
    who: A, at: jan("22:50"), tool: "add_claim", as: "settings",
    args: { text: "Raised max_wal_senders on db1 from 3 to 32. PostgreSQL then refused to start, reporting too many semaphores, until max_connections was lowered from 8000 to 2000", source: `${S1} (Second incident); ${S2} (Timeline)` },
  },
  {
    // ~
    who: A, at: jan("23:10"), tool: "add_claim", as: "blocked",
    args: { text: "pg_basebackup still hangs with no output. The cause must be db2's data directory: it is still there, and the earlier attempts may have left files in it", source: `${S1} (Third incident); ${S2} (Timeline)` },
  },
  {
    // ~
    who: A, at: jan("23:25"), tool: "add_claim", as: "remove",
    args: { text: "Removing db2's data directory again, so that pg_basebackup will run", source: `${S1} (Third incident)` },
  },
  { who: A, at: jan("23:26"), tool: "link", args: { from: "@blocked", relation: "SUPPORTS", to: "@remove" } },
  {
    who: A, at: jan("23:27"), tool: "add_claim", as: "wrongHost",
    args: { text: "The removal ran on db1, the primary, not on db2. It was stopped at 23:27 UTC, but about 300 GB is gone and about 4.5 GB is left", source: `${S1} (Third incident)`, replaces: ["@remove"] },
  },
  {
    // ~
    who: A, at: jan("23:30"), tool: "add_claim", as: "noFailover",
    args: { text: "There is nothing to fail over to: db2's data directory is empty and db1 has lost its data. GitLab.com is taken down", source: `${S1} (Third incident); ${S2} (root cause analysis)`, replaces: ["@standby"] },
  },
  {
    // ~
    who: A, at: jan("23:35"), tool: "ask_question", as: "where",
    args: { text: "Where are the regular database backups stored?", about: ["@dump"] },
  },
  {
    // ~
    who: B, at: jan("23:45"), tool: "add_claim", as: "empty",
    args: { text: "There is no recent pg_dump backup: the backup files are only a few bytes each and the S3 bucket is empty", source: `${S1} (Problems encountered)`, replaces: ["@dump"], answers: ["@where"] },
  },

  // 1 Feb: recovery. Times are the notes'.
  {
    who: N, at: feb1("00:36"), tool: "add_claim", as: "twoSnapshots",
    args: { text: "The only usable copies of the database are two LVM snapshots: the automatic one, about 24 hours old, and the one team-member-1 took by hand at about 17:20 UTC", source: `${S1} (Problems encountered); ${S2} (LVM snapshots)` },
  },
  { who: N, at: feb1("00:37"), tool: "link", args: { from: "@snapshot", relation: "SUPPORTS", to: "@twoSnapshots" } },
  {
    who: N, at: feb1("00:55"), tool: "add_claim", as: "plan",
    args: { text: "Recovery plan: copy the staging database, which was made from the 17:20 snapshot, back to production. About six hours of data will be lost; the other snapshot would lose almost 24", source: `${S1} (Recovery); ${S2} (Recovering GitLab.com)` },
  },
  { who: N, at: feb1("00:56"), tool: "link", args: { from: "@twoSnapshots", relation: "SUPPORTS", to: "@plan" } },
  { who: N, at: feb1("00:57"), tool: "link", args: { from: "@empty", relation: "SUPPORTS", to: "@plan" } },
  { who: N, at: feb1("00:58"), tool: "link", args: { from: "@noFailover", relation: "SUPPORTS", to: "@plan" } },
  {
    // ~
    who: N, at: feb1("01:30"), tool: "add_claim", as: "five",
    args: { text: "Of the five backup and replication techniques deployed, none is working reliably or was set up in the first place", source: `${S1} (Problems encountered)` },
  },
  {
    // ~
    who: N, at: feb1("01:32"), tool: "add_claim", as: "hooksLost",
    args: { text: "Webhooks will be lost unless they can be recovered from a regular backup from the last 24 hours, because the copy to staging removes them", source: `${S1} (Problems encountered)` },
  },
  {
    // ~
    who: N, at: feb1("01:35"), tool: "add_claim", as: "lossNotes",
    args: { text: "Database data created between 17:20 and 23:25 UTC on 31 Jan is lost: about six hours of issues, merge requests, users, comments and snippets. Git repositories and wikis are not affected", source: `${S1}`, about_from: "2017-01-31", about_to: "2017-01-31" },
  },
  {
    who: N, at: feb1("18:14"), tool: "add_claim", as: "online",
    args: { text: "GitLab.com is back online", source: `${S1} (update of 18:14 UTC)`, about_from: "2017-02-01", about_to: "2017-02-01" },
  },

  // 10 Feb: the postmortem. Day only; the minutes just keep the order.
  {
    who: M, at: feb10("12:00"), tool: "add_claim", as: "load",
    args: { text: "The load had two causes: spam, and a background job hard-deleting the account of a GitLab employee that an abuse report had flagged by mistake", source: `${S2} (root cause analysis)`, replaces: ["@spam"] },
  },
  {
    who: M, at: feb10("12:02"), tool: "add_claim", as: "silent",
    args: { text: "pg_basebackup was not blocked by the data directory: it waits without output until the primary starts sending data. Neither the runbooks nor its documentation said so", source: `${S2} (Timeline)`, replaces: ["@blocked"] },
  },
  {
    who: M, at: feb10("12:04"), tool: "add_claim", as: "why",
    args: { text: "The pg_dump backups failed because they ran with PostgreSQL 9.2 binaries against a 9.6 database. Nobody knew, because the failure emails were rejected for lacking a DMARC signature", source: `${S2} (Broken recovery procedures)`, supports: ["@empty"] },
  },
  {
    who: M, at: feb10("12:06"), tool: "add_claim", as: "four",
    args: { text: "Four procedures were in place: pg_dump, LVM snapshots, Azure disk snapshots and replication. The restore came from an LVM snapshot", source: `${S2} (Broken recovery procedures)`, replaces: ["@five"] },
  },
  {
    who: M, at: feb10("12:08"), tool: "add_claim", as: "hooksBack",
    args: { text: "Webhooks were restored, from a second database built from the snapshot without the step that removes them", source: `${S2} (Recovering GitLab.com)`, replaces: ["@hooksLost"] },
  },
  {
    who: M, at: feb10("12:10"), tool: "add_claim", as: "slow",
    args: { text: "The copy from staging took about 18 hours, because staging ran on Azure classic storage without Premium Storage and its disks were limited to about 60 Mbps. The database was restored at 17:00 UTC on 1 Feb", source: `${S2} (Recovering GitLab.com)`, about_from: "2017-02-01", about_to: "2017-02-01" },
  },
  {
    who: M, at: feb10("12:12"), tool: "add_claim", as: "lossIntro",
    args: { text: "Database data created between 17:20 and 00:00 UTC is lost: by best estimate about 5,000 projects, 5,000 comments and 700 new user accounts", source: `${S2} (introduction)`, about_from: "2017-01-31", about_to: "2017-01-31", replaces: ["@lossNotes"] },
  },
  {
    who: M, at: feb10("12:14"), tool: "add_claim", as: "lossSection",
    args: { text: "Database data created between 17:20 and 23:30 UTC on 31 Jan is lost: at least 5,000 projects, 5,000 comments and roughly 700 users", source: `${S2} (Data loss and impact)`, about_from: "2017-01-31", about_to: "2017-01-31", contradicts: ["@lossIntro"] },
  },
  {
    who: M, at: feb10("12:16"), tool: "add_claim", as: "hourly",
    args: { text: "Planned: LVM snapshots of the production databases every hour, not every 24 (infrastructure issue 1098)", source: `${S2} (Improving recovery procedures)` },
  },
  {
    who: M, at: feb10("12:18"), tool: "add_claim", as: "owner",
    args: { text: "An owner for data durability will be assigned, because nobody owned testing the backups, so they were not tested", source: `${S2} (root cause analysis; Improving recovery procedures)` },
  },
  { who: M, at: feb10("12:17"), tool: "link", args: { from: "@twoSnapshots", relation: "SUPPORTS", to: "@hourly" } },
  { who: M, at: feb10("12:19"), tool: "link", args: { from: "@why", relation: "SUPPORTS", to: "@owner" } },
  {
    who: M, at: feb10("12:20"), tool: "ask_question", as: "azure",
    args: { text: "Should Azure disk snapshots be enabled on the production database servers? (infrastructure issue 1099)", about: ["@enough"] },
  },
  {
    who: M, at: feb10("12:22"), tool: "reply",
    args: { question: "@azure", text: "Still being looked into. Restoring a snapshot inside one storage account is quick, but across accounts it can take hours to days." },
  },
];
