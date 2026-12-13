import test from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../worker.js";

const TOKEN = "test-token-1234567890";
function fakeScript(withPatch = true) {
  const store = { updatedAt: 1, data: {
    techs: [{ id: "t1", name: "Prem Kumar", active: true }, { id: "t2", name: "Ismail Khan", active: true }, { id: "t3", name: "Prem Raj", active: true }],
    amc: [{ id: "a1", month: "2026-12", amcNo: "70099", site: "Spark Logistics", system: "Fire Alarm", serviceNo: "2nd Serv", status: "Open", report: "Not submitted", techs: [], schedDate: "2026-12-01" }],
    gmc: [{ id: "g1", month: "2026-12", gmcNo: "P80098", client: "Henkel", clientRaw: "Henkel Jubail", desc: "Replace detectors", status: "Ongoing", report: "Not submitted", qtn: "Sent", techs: ["t2"] }],
    duties: [], notes: [], oncall: [], contracts: [], files: [], equip: [], tomb: {} } };
  const calls = [];
  const fetchImpl = async (url, opt) => {
    calls.push({ url, opt });
    const ok = (o) => ({ json: async () => o });
    if (opt.method === "GET") return url.includes("key=secret") ? ok({ ok: true, updatedAt: store.updatedAt, data: structuredClone(store.data) }) : ok({ ok: false, error: "wrong key" });
    const b = JSON.parse(opt.body);
    if (b.key !== "secret") return ok({ ok: false, error: "wrong key" });
    if (b.action === "mcp_patch" && withPatch) {
      for (const [k, L] of Object.entries(b.upserts)) for (const r of L) {
        const i = store.data[k].findIndex((x) => x.id === r.id); if (i > -1) store.data[k][i] = r; else store.data[k].push(r);
      }
      for (const [k, L] of Object.entries(b.deletes)) store.data[k] = store.data[k].filter((x) => !L.includes(x.id));
      return ok({ ok: true });
    }
    if (b.action === "a_events") return ok({ ok: true, version: "x", tools: [{ id: "k1", name: "Smoke Test Kit", holder: "Prem Kumar" }], events: [] });
    if (b.action) return ok({ ok: false, error: "no data sent" });
    store.data = b.data; store.updatedAt = Date.now(); return ok({ ok: true });
  };
  return { store, calls, env: { SYNC_URL: "https://script.example/exec", SYNC_KEY: "secret", MCP_TOKEN: TOKEN, fetchImpl } };
}
let nid = 1;
async function rpc(env, method, params, path = "/mcp/" + TOKEN, headers = {}) {
  const r = await handleRequest(new Request("https://x.dev" + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: nid++, method, params }) }), env);
  return { status: r.status, body: r.status === 200 ? await r.json() : null };
}
const call = async (env, name, args) => {
  const r = await rpc(env, "tools/call", { name, arguments: args });
  const res = r.body.result;
  return { err: !!res.isError, text: res.content[0].text, json: res.isError ? null : JSON.parse(res.content[0].text) };
};

test("auth: wrong or missing token is refused, bearer works", async () => {
  const { env } = fakeScript();
  assert.equal((await rpc(env, "ping", {}, "/mcp/wrong-token-xxxxxxxx")).status, 401);
  assert.equal((await rpc(env, "ping", {}, "/mcp")).status, 401);
  assert.equal((await rpc(env, "ping", {}, "/mcp", { Authorization: "Bearer " + TOKEN })).status, 200);
});

test("initialize and tools/list", async () => {
  const { env } = fakeScript();
  const init = await rpc(env, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
  assert.equal(init.body.result.protocolVersion, "2025-06-18");
  const r = await handleRequest(new Request("https://x.dev/mcp/" + TOKEN, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) }), env);
  assert.equal(r.status, 202);
  const list = await rpc(env, "tools/list", {});
  const names = list.body.result.tools.map((t) => t.name);
  for (const n of ["tracker_summary", "list_amc", "list_gmc", "update_amc", "update_gmc", "assign_duty", "tools_status"]) assert.ok(names.includes(n), n);
});

test("read tools", async () => {
  const { env } = fakeScript();
  const s = await call(env, "tracker_summary", { month: "2026-12" });
  assert.equal(s.json.amc.total, 1);
  const a = await call(env, "list_amc", { search: "spark" });
  assert.equal(a.json.rows[0].amcNo, "70099");
  const g = await call(env, "get_job", { kind: "gmc", ref: "80098" });
  assert.equal(g.json.client, "Henkel");
  assert.deepEqual(g.json.technicians, ["Ismail Khan"]);
  const tl = await call(env, "tools_status", {});
  assert.equal(tl.json.tools[0].holder, "Prem Kumar");
});

test("completion rules are enforced", async () => {
  const { env, store } = fakeScript();
  const e1 = await call(env, "update_amc", { ref: "70099", status: "Completed" });
  assert.ok(e1.err && /Service report/.test(e1.text));
  const e2 = await call(env, "update_gmc", { ref: "P80098", status: "Completed" });
  assert.ok(e2.err && /JCC/.test(e2.text));
  const ok = await call(env, "update_gmc", { ref: "P80098", status: "completed", jccNo: "JCC-551" });
  assert.equal(ok.json.row.status, "Completed");
  assert.equal(store.data.gmc[0].jccNo, "JCC-551");
  assert.ok(store.data.gmc[0].mod > 0 && store.data.gmc[0].doneDate);
});

test("ambiguous technician name is refused, assign duty links job", async () => {
  const { env, store } = fakeScript();
  const bad = await call(env, "assign_duty", { date: "2026-12-15", technicians: ["Prem"], kind: "amc", ref: "70099" });
  assert.ok(bad.err && /unclear/.test(bad.text));
  const ok = await call(env, "assign_duty", { date: "2026-12-15", technicians: ["prem kumar", "Ismail"], kind: "amc", ref: "70099" });
  assert.equal(store.data.duties.length, 1);
  assert.equal(store.data.duties[0].ref, "amc|a1");
  assert.deepEqual(store.data.amc[0].techs, ["t1", "t2"]);
  const del = await call(env, "remove_duty", { id: ok.json.duty.id });
  assert.ok(del.json.removed);
  assert.equal(store.data.duties.length, 0);
});

test("falls back to whole-file save on an older Apps Script", async () => {
  const { env, store } = fakeScript(false);
  const r = await call(env, "add_gmc", { gmcNo: "80123", client: "Movenpick", desc: "Hose reel repair" });
  assert.ok(!r.err, r.text);
  assert.ok(store.data.gmc.some((g) => g.gmcNo === "P80123"));
  const dup = await call(env, "add_gmc", { gmcNo: "P80123", client: "x" });
  assert.ok(dup.err);
});
