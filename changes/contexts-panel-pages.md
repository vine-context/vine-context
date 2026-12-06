### The contexts panel and explorer open in the chat for a large context

`open_view` used to send a view the whole context, which Claude Code refused
once it grew past about 100 KB. It now sends the first page, and the contexts
panel and explorer fetch the rest themselves.
