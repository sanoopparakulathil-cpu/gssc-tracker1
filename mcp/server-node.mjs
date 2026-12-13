// Run the GSSC Tracker MCP server on your own computer (Node 18 or newer).
//   SYNC_URL=... SYNC_KEY=... MCP_TOKEN=... node server-node.mjs
// Then connect to http://localhost:8787/mcp/<MCP_TOKEN>
import http from "node:http";
import { handleRequest } from "./worker.js";

const PORT = Number(process.env.PORT || 8787);
const env = { SYNC_URL: process.env.SYNC_URL, SYNC_KEY: process.env.SYNC_KEY, MCP_TOKEN: process.env.MCP_TOKEN };

http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const request = new Request(`http://${req.headers.host || "localhost"}${req.url}`, {
      method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
    });
    const out = await handleRequest(request, env);
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  } catch (e) {
    res.writeHead(500, { "Content-Type": "text/plain" });
    res.end(String(e));
  }
}).listen(PORT, () => console.log(`GSSC Tracker MCP on http://localhost:${PORT}/mcp/<MCP_TOKEN>`));
