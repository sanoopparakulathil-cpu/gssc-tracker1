# gssc-tracker1
## Claude connector (MCP)

Claude can read and update the tracker (AMC, GMC, duties, notes, tool holders) through a
connector built into the app's Google script (`gssc-sync.gs`), with a small no-settings relay
in `netlify/functions/mcp.mjs`. No Cloudflare Worker is needed. Setup steps and tests are in
[mcp/README.md](mcp/README.md).
