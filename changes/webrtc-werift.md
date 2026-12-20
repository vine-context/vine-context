---
bump: minor
---
### TURN over TCP and TLS works: WebRTC is now werift

Vine's links now use [werift](https://github.com/shinyoshiaki/werift-webrtc), WebRTC written in TypeScript, in place of node-datachannel. node-datachannel's prebuilt library (libjuice) couldn't reach a TURN server over TCP or TLS: `vine turn set --tcp` and `--tls` were saved but did nothing, and so did Cloudflare's TURN over TLS on port 443. Those are what a network that blocks UDP needs, and they work now. A TURN server set for UDP also falls back to TCP when UDP gets no answer.

Members on earlier versions still link with this one: the connection is standard WebRTC either way. There's no native WebRTC binary any more, so installs are smaller (werift is bundled into `dist/cli.js`), and `vine doctor`'s check is now called `webrtc`.
