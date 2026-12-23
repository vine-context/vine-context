---
bump: minor
---
### Setup has a new look

- `vine setup` asks everything at the start (your name, and whether to go ahead), then does the work without interrupting. You can see the commands before you agree to them.
- Every wait shows a spinner that says what is happening, and for how long once it takes more than two seconds.
- What npm and your agents print is kept back. When one fails, setup says why in a line or two, gives the way out, and says where the full output is.
- It suits the terminal: narrow windows, no colour (`NO_COLOR`), no symbols, pipes, CI and screen readers (`ACCESSIBLE=1`) each get output that reads well there.
- A TURN server is no longer a question. Setup says when your network may need one and which command adds it, and `vine setup --turn cloudflare` still sets it up in one go.
- `vine setup --agent other` prints the settings for Cursor or any other agent. It was `--agent none`, which still works.
