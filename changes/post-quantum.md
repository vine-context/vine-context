---
bump: minor
---
### Post-quantum protection for links, joins and signatures

Links between members, and the join that hands a newcomer the graph, now agree keys of their own with a hybrid post-quantum key exchange (X25519 and ML-KEM-1024), mixed with the group secret or the join code's secret, and seal every frame with AES-256-GCM. WebRTC's DTLS still encrypts the channel, but agrees its keys with elliptic curves only, so a recording of a link could otherwise be opened by a future quantum computer.

Every change is now signed twice: with the member's Ed25519 key, as before, and with an ML-DSA-87 key that each machine makes on first use. A new context holds its creator and everyone who joins to their ML-DSA key from the start. In a context from before this release, each member's vine registers its key the first time it opens the context after updating; from then on a change of theirs counts only with that key's signature, so forging their Ed25519 signature is no longer enough to write as them. The link and join handshakes are signed with both keys too.

`context_info` reports this under `post_quantum`: the algorithms in use, how many members have a key, and who hasn't yet (their vine needs updating, or hasn't opened the context since).

This changes the sync protocol (2 to 3): every member needs this version to link, and a join code must be made and used on it. Members on an older vine are told to update, as before. Each change is about 6 KB larger on disk and on the wire.

Not covered: the signalling messages are sealed as before (AES-256-GCM under a key from the group secret, which a quantum computer doesn't weaken in practice); the libraries are not FIPS-validated; and a member who never updates stays on Ed25519 alone. [How it works](docs/HOW-IT-WORKS.md#post-quantum-signatures) has the detail.
