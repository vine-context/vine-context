### A listing in the MCP Registry

`package.json` now carries `mcpName` (`io.github.vine-context/vine-context`), which the
[MCP Registry](https://registry.modelcontextprotocol.io) reads from the npm package to
confirm who owns the listing, and `server.json` describes the server to it: the npm
package, started as `vine-context mcp` over stdio. `npm version` keeps `server.json`'s
versions the same as the package's. Publishing the listing is a separate step, run by
hand with `mcp-publisher publish` after a release.
