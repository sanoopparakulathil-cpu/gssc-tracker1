/**
 * GSSC Tracker — Claude connector relay
 *
 * All the tracker logic lives in your own Google Apps Script (gssc-sync.gs).
 * Claude cannot call that script directly: Google answers every POST with a
 * redirect to another web address, and Claude's connector refuses to follow
 * such redirects. This little function sits in between and does nothing else:
 *
 *   Claude  --POST-->  /mcp/<script id>/<connector password>   (this file)
 *           --POST-->  https://script.google.com/macros/s/<script id>/exec?mcp=<password>
 *
 * It stores nothing and needs no settings or secrets. The password travels
 * inside the address and is checked by your Google script, not here.
 * The tracker app (Data & team > Claude connector) builds the full address.
 */

const SCRIPT_ID = /^[A-Za-z0-9_-]{20,120}$/;
const TOKEN = /^[A-Za-z0-9]{20,100}$/;
const GOOGLE_HOSTS = ["script.google.com", "script.googleusercontent.com"];
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Mcp-Method, Mcp-Name",
};

const reply = (status, body) => new Response(body == null ? null : JSON.stringify(body), {
  status, headers: { ...CORS, ...(body == null ? {} : { "Content-Type": "application/json" }) } });
const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** opts.google lets the tests point at a fake Google; in real use it is script.google.com */
export async function relay(request, opts = {}) {
  const google = opts.google || "https://script.google.com";
  const fetchImpl = opts.fetch || fetch;
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean);
  const i = parts.indexOf("mcp");
  const scriptId = parts[i + 1], token = parts[i + 2];

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (i < 0 || !SCRIPT_ID.test(scriptId || "") || !TOKEN.test(token || "") || parts.length !== i + 3) {
    if (request.method === "GET" && i > -1 && parts.length === i + 1) {
      return new Response("GSSC Tracker connector relay is running. Get your connector address from the tracker app: Data & team > Claude connector.",
        { headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8" } });
    }
    return reply(404, rpcError(null, -32001, "Not a GSSC connector address. Copy it again from the tracker app: Data & team > Claude connector."));
  }
  // No server-to-client stream and no sessions: answer GET / DELETE the way the MCP spec asks.
  if (request.method !== "POST") return reply(405, rpcError(null, -32000, "Use POST."));

  const body = await request.text();
  let msg;
  try { msg = JSON.parse(body); } catch (e) { return reply(400, rpcError(null, -32700, "Parse error")); }
  const msgs = Array.isArray(msg) ? msg : [msg];
  // Notifications (no id) need no answer; skip the slow trip to Google.
  if (msgs.every((m) => m && (m.id === undefined || m.id === null) && !("result" in m) && !("error" in m))) return reply(202, null);

  const target = `${google}/macros/s/${scriptId}/exec?mcp=${encodeURIComponent(token)}`;
  let res, text;
  try {
    res = await fetchImpl(target, { method: "POST", redirect: "follow", body,
      headers: { "Content-Type": "text/plain;charset=utf-8" } });
    text = await res.text();
  } catch (e) {
    return reply(502, rpcError(msgs[0] && msgs[0].id, -32603, "Could not reach your Google script: " + (e && e.message ? e.message : e)));
  }
  const finalHost = new URL(res.url || target).hostname;
  if (!opts.google && !GOOGLE_HOSTS.includes(finalHost)) {
    return reply(502, rpcError(msgs[0] && msgs[0].id, -32603,
      "Google asked for a sign-in. In Apps Script open Deploy > Manage deployments and set Who has access to Anyone."));
  }
  let out;
  try { out = JSON.parse(text); } catch (e) {
    return reply(502, rpcError(msgs[0] && msgs[0].id, -32603,
      "Your Google script gave an unexpected answer. Make sure the new gssc-sync.gs is deployed (Deploy > Manage deployments > New version)."));
  }
  if (out && out.error && out.error.code === -32001) return reply(403, out);
  return reply(200, out);
}

export default (request) => relay(request);
export const config = { path: ["/mcp", "/mcp/*"] };
