// End-to-end test: the REAL gssc-sync.gs runs inside a fake Google environment,
// served over HTTP the way script.google.com serves it (POST/GET answered with a
// 302 redirect to the result). The MCP server runs as a real HTTP server, and a
// client talks MCP to it over the network. Finally the app's own merge code from
// index.html takes the saved data, to prove a change from Claude reaches the app.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import vm from "node:vm";
import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { handleRequest } from "../worker.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const KEY = "test-sync-key-0123456789";
const TOKEN = "test-mcp-token-0123456789";

/* ---------------- a tiny Google Apps Script runtime ---------------- */
function googleSandbox() {
  const files = new Map(); // name -> file
  let fid = 0;
  const mkFile = (name, content) => {
    const f = { id: "f" + ++fid, name, content: String(content), trashed: false,
      getBlob: () => ({ getDataAsString: () => f.content }), setContent: (c) => { f.content = String(c); return f; },
      isTrashed: () => f.trashed, getId: () => f.id, getUrl: () => "https://drive.example/" + f.id };
    files.set(name, f); return f;
  };
  const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
  let locked = false;
  const out = (s) => ({ content: s, setMimeType() { return this; } });
  const ctx = {
    DriveApp: {
      getFilesByName: (n) => iter(files.has(n) ? [files.get(n)] : []),
      createFile: (n, c) => mkFile(n, c),
      getFoldersByName: () => iter([]),
      createFolder: () => ({ createFile: (b) => mkFile("upload", "") }),
    },
    MimeType: { PLAIN_TEXT: "text/plain" },
    ContentService: { createTextOutput: out, MimeType: { JSON: "json", ICAL: "ical" } },
    LockService: { getScriptLock: () => ({
      waitLock: () => { if (locked) throw new Error("lock held"); locked = true; },
      releaseLock: () => { locked = false; } }) },
    PropertiesService: { getScriptProperties: () => { const p = {}; return { getProperty: (k) => p[k] || null, setProperty: (k, v) => { p[k] = v; } }; } },
    CacheService: { getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      formatDate: (d, tz, fmt) => new Date(d.getTime() + 3 * 3600e3).toISOString().slice(0, 10),
      base64Decode: (s) => [...Buffer.from(s, "base64")],
      newBlob: (b, m, n) => ({ b, m, n }),
      computeDigest: (alg, s) => [...crypto.createHash("sha256").update(s).digest()].map((x) => (x > 127 ? x - 256 : x)),
      DigestAlgorithm: { SHA_256: "sha256" },
    },
    UrlFetchApp: { fetch: () => { throw new Error("no network in test"); } },
    CalendarApp: {},
    Date, JSON, Math, String, Number, Object, Array, Error, RegExp, parseInt, isNaN,
  };
  vm.createContext(ctx);
  const src = fs.readFileSync(ROOT + "gssc-sync.gs", "utf8").replace(/^var KEY = ".*";$/m, `var KEY = "${KEY}";`);
  vm.runInContext(src, ctx, { filename: "gssc-sync.gs" });
  return { ctx, files };
}

/* ---- serve the script like script.google.com: 302 to a one-time result URL ---- */
function serveScript(g) {
  const results = new Map(); let n = 0;
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    if (u.pathname === "/echo") {
      const body = results.get(u.searchParams.get("id")); results.delete(u.searchParams.get("id"));
      res.writeHead(body ? 200 : 404, { "Content-Type": "application/json" }); return res.end(body || "{}");
    }
    if (u.pathname !== "/exec") { res.writeHead(404); return res.end(); }
    let raw = ""; for await (const c of req) raw += c;
    const e = req.method === "POST" ? { postData: { contents: raw } } : { parameter: Object.fromEntries(u.searchParams) };
    const r = req.method === "POST" ? g.ctx.doPost(e) : g.ctx.doGet(e);
    const id = String(++n); results.set(id, r.content);
    res.writeHead(302, { Location: `/echo?id=${id}` }); res.end();
  });
  return new Promise((ok) => server.listen(0, () => ok({ server, url: `http://127.0.0.1:${server.address().port}/exec` })));
}

function serveMcp(env) {
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const out = await handleRequest(new Request("http://x" + req.url, { method: req.method, headers: req.headers,
      body: req.method === "POST" ? Buffer.concat(chunks) : undefined }), env);
    res.writeHead(out.status, Object.fromEntries(out.headers)); res.end(Buffer.from(await out.arrayBuffer()));
  });
  return new Promise((ok) => server.listen(0, () => ok({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

/* the app's own merge function, taken from index.html */
function appMerge() {
  const html = fs.readFileSync(ROOT + "index.html", "utf8");
  const coll = html.match(/var COLL=\[[^\]]*\];/)[0];
  const start = html.indexOf("function mergeRemote(rem){");
  const end = html.indexOf("function syncStatusText(", start);
  const ctx = { state: null }; vm.createContext(ctx);
  vm.runInContext(coll + html.slice(start, end), ctx);
  return ctx;
}

/* ---------------------------------- test ---------------------------------- */
test("full round trip: MCP client -> MCP server -> real gssc-sync.gs -> app merge", async (t) => {
  const g = googleSandbox();
  const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const seed = {
    techs: [{ id: "t1", name: "Prem Kumar", active: true }, { id: "t2", name: "Ismail Khan", active: true }],
    amc: [{ id: "a1", month, amcNo: "70099", site: "Spark Logistics", system: "Fire Alarm", serviceNo: "2nd Serv", status: "Open", report: "Not submitted", techs: [], mod: 1 },
          { id: "a2", month, amcNo: "60134", site: "Movenpick", system: "FM-200", serviceNo: "1st Serv", status: "Open", report: "Not submitted", techs: [], mod: 1 },
          { id: "a3", month, amcNo: "70210", site: "ABP Tower", system: "Fire Pump", serviceNo: "3rd Serv", status: "Open", report: "Not submitted", techs: [], mod: 1 }],
    gmc: [{ id: "g1", month, gmcNo: "P80098", client: "Henkel", clientRaw: "Henkel Jubail", desc: "Replace detectors", status: "Ongoing", report: "Not submitted", qtn: "Sent", techs: ["t2"], mod: 1 }],
    duties: [], notes: [], oncall: [], contracts: [], files: [], equip: [], tomb: {},
  };
  g.ctx.doPost({ postData: { contents: JSON.stringify({ key: KEY, data: seed }) } });
  // a technician took the Smoke Test Kit out (technician file)
  g.files.set("gssc-tech-data.json", undefined); g.files.delete("gssc-tech-data.json");
  g.ctx.DriveApp.createFile("gssc-tech-data.json", JSON.stringify({ tools: [{ id: "k1", name: "Smoke Test Kit" }],
    events: [{ id: "e1", ts: Date.now() - 3600e3, kind: "tool", act: "out", toolId: "k1", tool: "Smoke Test Kit", techId: "t1", tech: "Prem Kumar", site: "Spark" }] }));

  const script = await serveScript(g);
  const mcp = await serveMcp({ SYNC_URL: script.url, SYNC_KEY: KEY, MCP_TOKEN: TOKEN });
  t.after(() => { script.server.close(); mcp.server.close(); });

  let id = 0;
  const rpc = async (method, params, path = "/mcp/" + TOKEN) => {
    const r = await fetch(mcp.base + path, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
    return { status: r.status, body: r.status === 200 ? await r.json() : null };
  };
  const call = async (name, args) => {
    const r = (await rpc("tools/call", { name, arguments: args })).body.result;
    return { err: !!r.isError, text: r.content[0].text, json: r.isError ? null : JSON.parse(r.content[0].text) };
  };

  // handshake
  assert.equal((await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } })).body.result.serverInfo.name, "gssc-tracker");
  assert.equal((await rpc("tools/list", {}, "/mcp/not-the-right-token-xx")).status, 401);
  assert.equal((await rpc("tools/list", {})).body.result.tools.length, 15);

  // reads through the real script
  const sum = await call("tracker_summary", {});
  assert.equal(sum.json.amc.total, 3);
  assert.equal(sum.json.gmcOpen.total, 1);
  assert.equal((await call("get_job", { kind: "gmc", ref: "80098" })).json.client, "Henkel");
  assert.equal((await call("tools_status", {})).json.tools[0].holder, "Prem Kumar");

  // rules hold
  assert.match((await call("update_gmc", { ref: "P80098", status: "Completed" })).text, /JCC number is compulsory/);
  assert.match((await call("update_amc", { ref: "70099", status: "Completed" })).text, /Service report is compulsory/);
  assert.match((await call("assign_duty", { date: today, technicians: ["Nobody"], kind: "amc", ref: "70099" })).text, /not found/);

  // the phone edits a3 (a row Claude does not touch) before it has synced.
  // Edits to the SAME row work as between phone and laptop today: the later save wins.
  const beforeApp = JSON.parse(g.files.get("gssc-tracker-data.json").content).data;
  const phone = structuredClone(beforeApp);
  phone.amc.find((a) => a.id === "a3").notes = "phone note"; phone.amc.find((a) => a.id === "a3").mod = Date.now();

  // writes from Claude
  const done = await call("update_gmc", { ref: "P80098", status: "Completed", jccNo: "JCC-5512", appendRemark: "closed by Claude test" });
  assert.equal(done.err, false, done.text);
  const duty = await call("assign_duty", { date: today, technicians: ["Prem", "Ismail"], kind: "amc", ref: "70099" });
  assert.equal(duty.err, false, duty.text);
  const amc = await call("update_amc", { ref: "60134", srNo: "SF/16659", status: "Completed" });
  assert.equal(amc.err, false, amc.text);
  const newJob = await call("add_gmc", { gmcNo: "80123", client: "Movenpick", desc: "Hose reel repair", technicians: ["Ismail Khan"] });
  assert.equal(newJob.err, false, newJob.text);
  await call("notes", { text: "Order smoke detectors for Henkel" });

  // check what is stored in "Drive"
  const stored = JSON.parse(g.files.get("gssc-tracker-data.json").content).data;
  const g1 = stored.gmc.find((x) => x.id === "g1");
  assert.equal(g1.status, "Completed"); assert.equal(g1.jccNo, "JCC-5512"); assert.equal(g1.doneDate, today);
  assert.ok(g1.mod > 1);
  assert.equal(stored.gmc.length, 2);
  assert.equal(stored.duties.length, 1);
  assert.deepEqual(stored.amc.find((x) => x.id === "a1").techs, ["t1", "t2"]);
  assert.equal(stored.amc.find((x) => x.id === "a2").status, "Completed");
  assert.equal(stored.notes.length, 1);

  // the app on the phone syncs: its own change and Claude's changes must both survive
  const app = appMerge();
  app.state = phone;
  const changed = app.mergeRemote(stored);
  assert.ok(changed >= 4, "app took Claude's changes, changed=" + changed);
  assert.equal(app.state.amc.find((a) => a.id === "a3").notes, "phone note", "phone edit kept");
  assert.equal(app.state.gmc.find((x) => x.id === "g1").status, "Completed", "Claude edit reached the app");
  assert.equal(app.state.duties.length, 1);
  assert.equal(app.state.gmc.length, 2);

  // remove the duty again: tombstone makes the app drop it too
  await call("remove_duty", { id: duty.json.duty.id });
  const after = JSON.parse(g.files.get("gssc-tracker-data.json").content).data;
  assert.equal(after.duties.length, 0);
  app.mergeRemote(after);
  assert.equal(app.state.duties.length, 0, "removed duty disappears from the app");
});
