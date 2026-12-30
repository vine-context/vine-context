---
bump: minor
---
### Fewer members at the relays

Every member's machine used to stay connected to the public Nostr relays the whole time it was online. The relays can't read anything, but each could see which IP addresses share a context, and for how long. Now two members, the greeters, stay to let others in, and everyone else leaves the relays about a minute after linking. It makes a difference from three members online.

- **Members are introduced to each other** over the links there already are, so someone who can't be reached by one member is tried by the others.
- **The greeters change daily,** and the next in line steps up when one goes offline. Everyone goes back to the relays when they have no links.
- **Volunteer an always-on machine** with `vine greeter on --context <name>`, or by asking your agent. It is picked first. The relays see its IP address for as long as it greets.
- **"Online" now includes members this machine has no direct link to,** in groups too large for everyone to be linked.
- **A clearer Settings tab** in the contexts panel: short rows in sections, switches where there were buttons, details closed until you ask, and the steps for adding a TURN server.

Members on earlier versions still sync with this one. They stay at the relays until they update. `VINE_GREETERS=off` keeps a machine there too.

Also fixed: after someone was removed, an admin's machine could stay listening in the group's earlier room for up to 30 days, though the person removed had already heard.
