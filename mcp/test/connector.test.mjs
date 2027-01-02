// End-to-end: the official MCP client talks to the REAL gssc-sync.gs, served the way
// script.google.com serves it (302 redirect to another origin, then GET for the answer),
// through the relay in netlify/functions/mcp.mjs. Then the app's own merge code from
// index.html takes the saved data, to prove a change from Claude reaches the app.
import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import http from "node:http";
import { googleSandbox, serveScript, appMerge, KEY } from "./google.mjs";
import { relay } from "../../netlify/functions/mcp.mjs";

async function serveRelay(google) {
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const out = await relay(new Request("http://relay.test" + req.url, { method: req.method, headers: req.headers,
      body: req.method === "POST" ? Buffer.concat(chunks) : undefined }), { google });
    res.writeHead(out.status, Object.fromEntries(out.headers)); res.end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const month = today.slice(0, 7);

function seedData(g) {
  const seed = {
    techs: [{ id: "t1", name: "Prem Kumar", active: true }, { id: "t2", name: "Ismail Khan", active: true }, { id: "t3", name: "Prem Raj", active: true }],
    amc: [{ id: "a1", month, amcNo: "70099", site: "Spark Logistics", system: "Fire Alarm", serviceNo: "2nd Serv", status: "Open", report: "Not submitted", techs: [], mod: 1 },
          { id: "a2", month, amcNo: "60134", site: "Movenpick", system: "FM-200", serviceNo: "1st Serv", status: "Open", report: "Not submitted", techs: [], mod: 1 },
          { id: "a3", month, amcNo: "70210", site: "ABP Tower", system: "Fire Pump", serviceNo: "3rd Serv", status: "Open", report: "Not submitted", techs: [], mod: 1 }],
    gmc: [{ id: "g1", month, gmcNo: "P80098", client: "Henkel", clientRaw: "Henkel Jubail", desc: "Replace detectors", status: "Ongoing", report: "Not submitted", qtn: "Sent", techs: ["t2"], mod: 1 }],
    duties: [], notes: [], oncall: [], contracts: [], files: [], equip: [], tomb: {},
  };
  const r = JSON.parse(g.ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify({ key: KEY, data: seed }) } }).getContent());
  assert.ok(r.ok);
  g.ctx.DriveApp.createFile("gssc-tech-data.json", JSON.stringify({ tools: [{ id: "k1", name: "Smoke Test Kit" }],
    events: [{ id: "e1", ts: Date.now() - 3600e3, kind: "tool", act: "out", toolId: "k1", tool: "Smoke Test Kit", techId: "t1", tech: "Prem Kumar", site: "Spark" }] }));
}
const appPost = (g, body) => JSON.parse(g.ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify({ key: KEY, ...body }) } }).getContent());
const stored = (g) => JSON.parse(g.files.get("gssc-tracker-data.json").content).data;

async function connect(url) {
  const client = new Client({ name: "connector-test", version: "1" });
  const transport = new StreamableHTTPClientTransport(new URL(url));
  const errors = [];
  client.onerror = (e) => errors.push(String(e));
  await client.connect(transport);
  return { client, errors };
}
const call = async (client, name, args) => {
  const r = await client.callTool({ name, arguments: args });
  return { err: !!r.isError, text: r.content[0].text, json: r.isError ? null : JSON.parse(r.content[0].text) };
};

test("app gets the connector address from the script, and can change it", async () => {
  const g = googleSandbox();
  const p = appPost(g, { action: "ping" });
  assert.equal(p.version, "2027-01-02-give-tool");
  assert.match(p.mcpToken, /^[0-9a-f]{44}$/);
  assert.equal(appPost(g, { action: "ping" }).mcpToken, p.mcpToken, "address stays the same");
  const r = appPost(g, { action: "mcp_reset" });
  assert.ok(r.ok && r.mcpToken && r.mcpToken !== p.mcpToken);
  assert.equal(appPost({ ctx: g.ctx }, { action: "ping", key: "wrong" }).error, "wrong key");
  // the app's expected script version matches the script
  const html = (await import("node:fs")).readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  assert.ok(html.includes('var WANT_SCRIPT="2027-01-02-give-tool"'));
});

test("wrong connector address is refused and nothing is read", async (t) => {
  const g = googleSandbox(); seedData(g);
  const s = await serveScript(g); t.after(() => s.close());
  const rl = await serveRelay(s.origin); t.after(() => rl.server.close());
  const r = await fetch(`${rl.base}/mcp/${s.scriptId}/notthetoken0123456789abcdef`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  assert.equal(r.status, 403);
  const j = await r.json();
  assert.equal(j.error.code, -32001);
  assert.ok(!JSON.stringify(j).includes("Spark"));
  assert.equal((await fetch(`${rl.base}/mcp/short/x`, { method: "POST", body: "{}" })).status, 404);
  assert.equal((await fetch(`${rl.base}/mcp/${s.scriptId}/0123456789abcdef0123`, { method: "GET" })).status, 405);
});

test("why the relay exists: the MCP client will not follow Google's redirect by itself", async (t) => {
  const g = googleSandbox(); seedData(g);
  const s = await serveScript(g); t.after(() => s.close());
  const tok = appPost(g, { action: "ping" }).mcpToken;
  await assert.rejects(connect(s.url + "?mcp=" + tok), /Redirect .* not followed/);
});

test("full round trip with the official MCP client through Google's redirect", async (t) => {
  const g = googleSandbox(); seedData(g);
  const log = [];
  const s = await serveScript(g, log); t.after(() => s.close());
  const rl = await serveRelay(s.origin); t.after(() => rl.server.close());
  const tok = appPost(g, { action: "ping" }).mcpToken;
  const { client, errors } = await connect(`${rl.base}/mcp/${s.scriptId}/${tok}`);
  t.after(() => client.close());

  assert.equal(client.getServerVersion().name, "gssc-tracker");
  assert.match(client.getInstructions(), /wait for a yes/);
  const tools = (await client.listTools()).tools;
  assert.equal(tools.length, 16);
  assert.ok(tools.find((x) => x.name === "tracker_summary").annotations.readOnlyHint);

  // reads
  const sum = await call(client, "tracker_summary", {});
  assert.equal(sum.json.amc.total, 3);
  assert.equal(sum.json.gmcOpen.total, 1);
  assert.equal((await call(client, "list_amc", { search: "spark" })).json.rows[0].amcNo, "70099");
  const job = await call(client, "get_job", { kind: "gmc", ref: "80098" });
  assert.equal(job.json.client, "Henkel"); assert.deepEqual(job.json.technicians, ["Ismail Khan"]);
  assert.equal((await call(client, "tools_status", {})).json.tools[0].holder, "Prem Kumar");

  // tools: add a new one straight to a technician; a held tool is refused
  assert.match((await call(client, "give_tool", { tool: "Head torch", technician: "Ismail" })).text, /addIfMissing/);
  const gave = await call(client, "give_tool", { tool: "Head torch", technician: "Ismail", addIfMissing: true });
  assert.equal(gave.err, false, gave.text); assert.equal(gave.json.addedToList, true);
  assert.match((await call(client, "give_tool", { tool: "smoke test kit", technician: "Ismail" })).text, /still with Prem Kumar/);
  const held = (await call(client, "tools_status", {})).json.tools;
  assert.equal(held.length, 2); assert.equal(held[1].holder, "Ismail Khan"); assert.equal(held[0].holder, "Prem Kumar");

  // rules hold
  assert.match((await call(client, "update_gmc", { ref: "P80098", status: "Completed" })).text, /JCC number is compulsory/);
  assert.match((await call(client, "update_amc", { ref: "70099", status: "Completed" })).text, /Service report is compulsory/);
  assert.match((await call(client, "assign_duty", { date: today, technicians: ["Prem"], kind: "amc", ref: "70099" })).text, /unclear/);
  assert.match((await call(client, "assign_duty", { date: today, technicians: ["Nobody"], kind: "amc", ref: "70099" })).text, /not found/);

  // the phone edits a3 before it has synced
  const phone = structuredClone(stored(g));
  phone.amc.find((a) => a.id === "a3").notes = "phone note"; phone.amc.find((a) => a.id === "a3").mod = Date.now();

  // writes
  const done = await call(client, "update_gmc", { ref: "P80098", status: "completed", jccNo: "JCC-5512", appendRemark: "closed by Claude test" });
  assert.equal(done.err, false, done.text);
  const duty = await call(client, "assign_duty", { date: today, technicians: ["Prem Kumar", "Ismail"], kind: "amc", ref: "70099" });
  assert.equal(duty.err, false, duty.text);
  assert.equal((await call(client, "update_amc", { ref: "60134", srNo: "SF/16659", status: "Completed" })).err, false);
  assert.equal((await call(client, "add_gmc", { gmcNo: "80123", client: "Movenpick", desc: "Hose reel repair", technicians: ["Ismail Khan"] })).err, false);
  assert.ok((await call(client, "add_gmc", { gmcNo: "P80123", client: "x" })).err, "duplicate refused");
  await call(client, "notes", { text: "Order smoke detectors for Henkel" });

  const d = stored(g);
  const g1 = d.gmc.find((x) => x.id === "g1");
  assert.equal(g1.status, "Completed"); assert.equal(g1.jccNo, "JCC-5512"); assert.equal(g1.doneDate, today); assert.ok(g1.mod > 1);
  assert.equal(d.gmc.length, 2); assert.equal(d.duties.length, 1); assert.equal(d.duties[0].ref, "amc|a1");
  assert.deepEqual(d.amc.find((x) => x.id === "a1").techs, ["t1", "t2"]);
  assert.equal(d.amc.find((x) => x.id === "a2").status, "Completed");
  assert.equal(d.notes.length, 1);

  // the phone syncs: its own change and Claude's changes both survive
  const app = appMerge();
  app.state = phone;
  assert.ok(app.mergeRemote(d) >= 4);
  assert.equal(app.state.amc.find((a) => a.id === "a3").notes, "phone note");
  assert.equal(app.state.gmc.find((x) => x.id === "g1").status, "Completed");
  assert.equal(app.state.duties.length, 1);

  // remove the duty: the app drops it too
  await call(client, "remove_duty", { id: duty.json.duty.id });
  assert.equal(stored(g).duties.length, 0);
  app.mergeRemote(stored(g));
  assert.equal(app.state.duties.length, 0);

  // every answer came the Google way: POST /exec -> 302 -> GET /echo on the other origin
  const posts = log.filter((x) => /^POST \/macros\/s\/.*\/exec$/.test(x)).length;
  assert.ok(posts >= 15);
  assert.equal(posts, log.filter((x) => x === "GET /echo").length);
  assert.deepEqual(errors.filter((e) => !/SSE|stream/i.test(e)), [], "no client errors");
});

test("the app's normal sync still works next to the connector", async () => {
  const g = googleSandbox(); seedData(g);
  const r = JSON.parse(g.ctx.doGet({ parameter: { key: KEY } }).getContent());
  assert.ok(r.ok && r.data.amc.length === 3);
  assert.equal(JSON.parse(g.ctx.doGet({ parameter: { key: "nope" } }).getContent()).error, "wrong key");
  // the old Worker's patch action still works
  const p = appPost(g, { action: "mcp_patch", upserts: { notes: [{ id: "n1", text: "x" }] } });
  assert.ok(p.ok); assert.equal(stored(g).notes.length, 1);
});
