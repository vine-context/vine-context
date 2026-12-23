### Setup is clearer about what matters

- A fresh install no longer warns that the plugin is newer than vine while that release is still being built, when there was nothing to update to.
- Setup no longer walks you into a Cloudflare form when you press Enter on a network that may need TURN. Skipping is the default, `vine setup --yes` no longer fails there, and it tells you the command to add one later.
- Ctrl-C at any question stops setup and says what was already done. At the hidden key question it used to carry on.
- Setup ends on what to do next. The settings for other agents are printed only when it found neither Claude Code nor Codex, or with `--agent none`.
