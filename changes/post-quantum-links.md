---
bump: minor
---
### Post-quantum protection for links and joins

Links between members, and the join that hands a newcomer the graph, now agree keys of their own with a hybrid post-quantum key exchange (X25519 and ML-KEM-1024), mixed with the group secret or the join code's secret, and seal every frame with AES-256-GCM. WebRTC's DTLS still encrypts the channel, but agrees its keys with elliptic curves only, so a recording of a link could otherwise be opened by a future quantum computer. The handshake's signatures and proofs cover the new keys.

This changes the sync protocol (2 to 3): every member needs this version to link, and a join code must be made and used on it. Members on an older vine are told to update, as before.
