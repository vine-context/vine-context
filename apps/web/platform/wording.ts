// vine's messages are written for a terminal. Where one tells the person to run a command, a browser
// says where the same thing is done on the page.

/** What a browser says in place of "run `vine turn set`": the relay form is in Settings. */
const RELAY_HERE = "one of you can add a relay (in a browser: Settings, then Connection) and try again.";

/** True for a message about networks that block direct links: the page offers the way to the relay form beside it. */
export const aboutRelay = (message: string): boolean => /\brelay\b|TURN server/i.test(message);

/** A message from vine, with its terminal advice put the browser's way. */
export function forBrowser(message: string): string {
  return message
    .replace(/one of you can set a TURN server \(run `vine turn set`[^)]*\) and try again\./, RELAY_HERE)
    .replace(
      /On a network behind a firewall, reach it over TLS on port 443 \(`vine turn set[^)]*\), which gets through most firewalls\./,
      'If a firewall is in the way, use a relay that answers on port 443 and turn on "Reach the relay over TLS": that gets through most firewalls.',
    )
    .replace(/your network may be blocking direct connections: run `vine doctor`\./, "your network may be blocking direct connections: check it in Settings, under Connection.")
    .replace(/Update yours \(.*\), then use the code again\./, "Reload this page to update yours, then use the code again.")
    .replace(/Run `vine turn set --provider cloudflare` \(or `npx vine-context setup`\) to set up Cloudflare's, free for this use\./, "Add one in Settings, under Connection.")
    .replace(/run `vine turn test` to check it\./, "check it in Settings, under Connection.");
}
