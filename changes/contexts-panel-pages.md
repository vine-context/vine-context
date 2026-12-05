### The contexts panel opens in the chat for a large context

`open_view` used to send the panel the whole context, which Claude Code refused
once it grew past about 100 KB. It now sends the first page, and the panel
fetches the rest itself.
