### Joining works with a TURN relay set

With a Cloudflare relay set, a link waited for every relay server to finish answering before it sent its addresses. One slow server held that up for 20 seconds or more on each side, so joins ran past the 30-second limit, including joins that worked without a relay. A link now sends its addresses once the relay's address is in and nothing new has come for 1.5 seconds, and after 8 seconds at most.

Measured on seven networks (home, a pod network and five NordVPN exits), every ordered pair: 17 of 42 joined before, 40 of 42 after, with the other two lost to the test rig.
