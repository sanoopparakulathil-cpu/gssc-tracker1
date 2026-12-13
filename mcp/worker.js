/**
 * GSSC Tracker — MCP server
 * Gulf Safety & Security Co. Ltd.
 *
 * Lets Claude (claude.ai, Claude Desktop, Claude Code) read and update the
 * AMC / GMC tracker through the same Google Apps Script sync the app uses.
 *
 * One file, no packages. Runs as a Cloudflare Worker (paste it into the
 * dashboard) or locally with Node (see server-node.mjs).
 *
 * Settings (never written in this file — set them as Worker secrets or
 * environment variables):
 *   SYNC_URL   the Apps Script address that ends with /exec
 *   SYNC_KEY   the same secret key the app uses (KEY in gssc-sync.gs)
 *   MCP_TOKEN  a new long random password just for this server
 *
 * Connect with:  https://<your-worker>.workers.dev/mcp/<MCP_TOKEN>
 * or send the token as  Authorization: Bearer <MCP_TOKEN>  to /mcp
 */

const SERVER_INFO = { name: "gssc-tracker", version: "1.0.0" };
const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const AMC_STATUS = ["Open", "Ongoing", "Completed", "Report Pending Sign", "On Hold", "Under Renewal", "Cancelled", "Postponed"];
const GMC_STATUS = ["Open", "Ongoing", "Completed", "Balance Work", "On Hold"];
const REPORT = ["Not submitted", "Submitted", "Signed / JCC received"];
const QTN = ["Not required", "To be sent", "Sent", "Approved", "Rejected"];
const ACTIVITIES = ["AMC", "GMC", "On-Call", "Site Survey", "Site Visit", "Project Work", "Office", "Leave"];
const LOCATIONS = ["Dammam", "Dammam 2", "Spark", "Jubail", "Al Khobar", "Dhahran", "Riyadh", "Ras Tanura", "Hofuf", "Yanbu", "Jeddah", "Other"];
const COLL = ["contracts", "amc", "gmc", "oncall", "duties", "techs", "files", "equip", "notes"];

/* ------------------------------------------------------------------ helpers */

const uid = () => Math.random().toString(36).slice(2, 9);
const lc = (s) => String(s == null ? "" : s).toLowerCase();
const hit = (v, q) => lc(v).includes(lc(q));
const todayRiyadh = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const isMonth = (s) => /^\d{4}-\d{2}$/.test(String(s || ""));
function gmcNorm(no) {
  no = String(no == null ? "" : no).trim().toUpperCase().replace(/\s+/g, "");
  return /^\d+$/.test(no) ? "P" + no : no;
}
function completeErr(kind, r) {
  if (kind === "amc" && !(r.srNo || (r.report && r.report !== "Not submitted")))
    return "Service report is compulsory: give the SR no or set report to Submitted before marking Completed.";
  if (kind === "gmc" && !r.jccNo) return "JCC number is compulsory to complete a GMC job: give jccNo first.";
  return "";
}
class UserError extends Error {}

/* ------------------------------------------------------------- sync backend */

class Tracker {
  constructor(env) {
    if (!env.SYNC_URL || !env.SYNC_KEY) throw new UserError("Server is not set up: SYNC_URL and SYNC_KEY are missing.");
    this.url = env.SYNC_URL;
    this.key = env.SYNC_KEY;
    this.fetch = env.fetchImpl || fetch;
  }
  async load() {
    const u = this.url + (this.url.includes("?") ? "&" : "?") + "key=" + encodeURIComponent(this.key) + "&t=" + Date.now();
    const r = await this.fetch(u, { method: "GET", redirect: "follow" });
    const j = await r.json();
    if (!j || !j.ok) throw new UserError("Tracker sync refused: " + ((j && j.error) || "no answer"));
    const d = j.data || {};
    COLL.forEach((k) => { if (!Array.isArray(d[k])) d[k] = []; });
    d.tomb = d.tomb || {};
    return d;
  }
  async post(body) {
    body.key = this.key;
    const r = await this.fetch(this.url, {
      method: "POST", redirect: "follow",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(body),
    });
    return r.json();
  }
  /** Save changed records. Uses the script's locked merge when available,
      otherwise falls back to read-merge-write of the whole file. */
  async save(upserts, deletes) {
    const now = Date.now();
    Object.keys(upserts || {}).forEach((k) => upserts[k].forEach((r) => { r.mod = now; }));
    const res = await this.post({ action: "mcp_patch", upserts: upserts || {}, deletes: deletes || {} });
    if (res && res.ok) return res;
    if (!res || res.error !== "no data sent") throw new UserError("Save failed: " + ((res && res.error) || "no answer"));
    // older gssc-sync.gs without mcp_patch: merge here
    const d = await this.load();
    Object.keys(upserts || {}).forEach((k) => {
      upserts[k].forEach((rec) => {
        const i = d[k].findIndex((x) => x.id === rec.id);
        if (i > -1) d[k][i] = rec; else d[k].push(rec);
        delete d.tomb[k + ":" + rec.id];
      });
    });
    Object.keys(deletes || {}).forEach((k) => {
      deletes[k].forEach((id) => { d[k] = d[k].filter((x) => x.id !== id); d.tomb[k + ":" + id] = now; });
    });
    d.updatedAt = now;
    const r2 = await this.post({ data: d });
    if (!r2 || !r2.ok) throw new UserError("Save failed: " + ((r2 && r2.error) || "no answer"));
    return r2;
  }
}

/* ------------------------------------------------------------ data shaping */

function techMap(d) { const m = {}; d.techs.forEach((t) => { m[t.id] = t.name; }); return m; }
function names(d, ids) { const m = techMap(d); return (ids || []).map((i) => m[i]).filter(Boolean); }
function resolveTechs(d, list) {
  const out = [], bad = [];
  (list || []).forEach((n) => {
    const q = lc(n).trim();
    const exact = d.techs.filter((t) => lc(t.name) === q || t.id === n);
    const f = exact.length ? exact : d.techs.filter((t) => t.active !== false && lc(t.name).includes(q));
    if (f.length === 1) out.push(f[0].id); else bad.push(n + (f.length ? " (matches " + f.map((t) => t.name).join(", ") + ")" : " (not found)"));
  });
  if (bad.length) throw new UserError("Technician name unclear: " + bad.join("; ") + ". Use list_technicians to see exact names.");
  return out;
}
const amcOut = (d, a, full) => {
  const o = { id: a.id, month: a.month, amcNo: a.amcNo, site: a.site, system: a.system, serviceNo: a.serviceNo,
    client: a.client, location: a.location, status: a.status, schedDate: a.schedDate || "", doneDate: a.doneDate || "",
    report: a.report, srNo: a.srNo || "", jccNo: a.jccNo || "", technicians: names(d, a.techs) };
  if (full) Object.assign(o, { qtn: a.qtn, doneBy: a.doneBy || "", techText: a.techText || "", notes: a.notes || "",
    progress: a.progress || "", contractStatus: a.contractStatus || "", freq: a.freq || "" });
  return o;
};
const gmcOut = (d, g, full) => {
  const o = { id: g.id, month: g.month, gmcNo: g.gmcNo, client: g.client, site: g.clientRaw || "", desc: g.desc || "",
    status: g.status, schedDate: g.schedDate || "", doneDate: g.doneDate || "", jccNo: g.jccNo || "",
    report: g.report, qtn: g.qtn, technicians: names(d, g.techs) };
  if (full) Object.assign(o, { scope: g.scope || "", jccDate: g.jccDate || "", doneBy: g.doneBy || "", location: g.location || "",
    progress: g.progress || "", remarks: g.remarks || "", items: g.items || [] });
  return o;
};
function findJob(d, kind, ref) {
  const list = kind === "amc" ? d.amc : d.gmc;
  let r = list.find((x) => x.id === ref);
  if (r) return r;
  const key = kind === "gmc" ? gmcNorm(ref) : String(ref).trim();
  const m = list.filter((x) => String(kind === "gmc" ? x.gmcNo : x.amcNo).toUpperCase() === key.toUpperCase());
  if (m.length === 1) return m[0];
  if (m.length > 1) throw new UserError(`${m.length} ${kind.toUpperCase()} rows have number ${ref} (different months/services). Pass the id instead: `
    + m.map((x) => `${x.id} = ${x.month} ${x.serviceNo || x.status}`).join("; "));
  throw new UserError(`No ${kind.toUpperCase()} row found for "${ref}". Use list_amc / list_gmc to find it.`);
}
function pickEnum(v, list, name) {
  if (v === undefined) return undefined;
  const f = list.find((x) => lc(x) === lc(v));
  if (!f) throw new UserError(`${name} must be one of: ${list.join(", ")}`);
  return f;
}
function pickDate(v, name) {
  if (v === undefined) return undefined;
  if (v === "" || isDate(v)) return v;
  throw new UserError(`${name} must be YYYY-MM-DD (or empty to clear).`);
}

/* ------------------------------------------------------------------ tools */

const S = (props, required) => ({ type: "object", properties: props, required: required || [], additionalProperties: false });
const str = (description, extra) => Object.assign({ type: "string", description }, extra || {});
const strs = (description) => ({ type: "array", items: { type: "string" }, description });

const TOOLS = [
  {
    name: "tracker_summary",
    description: "Overview of the GSSC tracker for a month: AMC and GMC counts by status, overdue and upcoming jobs, today's duties. Start here.",
    inputSchema: S({ month: str("YYYY-MM, default this month (Riyadh time)") }),
    annotations: { readOnlyHint: true },
    run: async (t, a) => {
      const d = await t.load(), m = a.month || todayRiyadh().slice(0, 7), today = todayRiyadh();
      const count = (L) => L.reduce((o, x) => { o[x.status || "Open"] = (o[x.status || "Open"] || 0) + 1; return o; }, {});
      const amc = d.amc.filter((x) => x.month === m), gmc = d.gmc.filter((x) => x.status !== "Completed");
      const open = (s) => s !== "Completed" && s !== "Cancelled";
      return {
        month: m, today,
        amc: { total: amc.length, byStatus: count(amc), reportsMissing: amc.filter((x) => x.status === "Completed" && x.report === "Not submitted").length },
        gmcOpen: { total: gmc.length, byStatus: count(gmc) },
        overdue: [...d.amc.filter((x) => open(x.status) && x.schedDate && x.schedDate < today).map((x) => ({ kind: "amc", id: x.id, no: x.amcNo, site: x.site, schedDate: x.schedDate, status: x.status })),
          ...d.gmc.filter((x) => open(x.status) && x.schedDate && x.schedDate < today).map((x) => ({ kind: "gmc", id: x.id, no: x.gmcNo, client: x.client, schedDate: x.schedDate, status: x.status }))].slice(0, 40),
        todayDuties: d.duties.filter((x) => x.date === today).map((x) => ({ site: x.siteText, activity: x.activity, technicians: names(d, x.techIds) })),
        openOnCall: d.oncall.filter((x) => x.status !== "Closed").length,
        lastSaved: d.updatedAt ? new Date(d.updatedAt).toISOString() : null,
      };
    },
  },
  {
    name: "list_amc",
    description: "List AMC service visits. Filter by month, status, technician or free text (site, AMC no, SR no, system, client).",
    inputSchema: S({ month: str("YYYY-MM; omit for all months"), status: str("e.g. Open, Completed"), technician: str("name or part of it"),
      search: str("free text"), limit: { type: "number", description: "max rows, default 100" } }),
    annotations: { readOnlyHint: true },
    run: async (t, a) => {
      const d = await t.load();
      let L = d.amc;
      if (a.month) L = L.filter((x) => x.month === a.month);
      if (a.status) L = L.filter((x) => lc(x.status) === lc(a.status));
      if (a.technician) L = L.filter((x) => names(d, x.techs).some((n) => hit(n, a.technician)) || hit(x.techText, a.technician));
      if (a.search) L = L.filter((x) => [x.site, x.amcNo, x.srNo, x.jccNo, x.system, x.client, x.notes, x.serviceNo].some((v) => hit(v, a.search)));
      L = L.slice().sort((x, y) => (x.month + x.site < y.month + y.site ? -1 : 1));
      return { count: L.length, rows: L.slice(0, a.limit || 100).map((x) => amcOut(d, x)) };
    },
  },
  {
    name: "list_gmc",
    description: "List GMC / OSF jobs. Completed jobs are hidden unless includeCompleted is true or status is given.",
    inputSchema: S({ month: str("YYYY-MM"), status: str("Open, Ongoing, Completed, Balance Work, On Hold"), technician: str("name"),
      search: str("free text: OSF no, client, description, JCC"), includeCompleted: { type: "boolean" }, limit: { type: "number" } }),
    annotations: { readOnlyHint: true },
    run: async (t, a) => {
      const d = await t.load();
      let L = d.gmc;
      if (a.status) L = L.filter((x) => lc(x.status) === lc(a.status));
      else if (!a.includeCompleted) L = L.filter((x) => x.status !== "Completed");
      if (a.month) L = L.filter((x) => x.month === a.month);
      if (a.technician) L = L.filter((x) => names(d, x.techs).some((n) => hit(n, a.technician)));
      if (a.search) L = L.filter((x) => [x.gmcNo, x.client, x.clientRaw, x.desc, x.jccNo, x.remarks, x.progress].some((v) => hit(v, a.search)));
      L = L.slice().sort((x, y) => (String(x.gmcNo) < String(y.gmcNo) ? 1 : -1));
      return { count: L.length, rows: L.slice(0, a.limit || 100).map((x) => gmcOut(d, x)) };
    },
  },
  {
    name: "get_job",
    description: "Full details of one AMC or GMC row, by id or by number (AMC no / OSF no such as P80098).",
    inputSchema: S({ kind: str("amc or gmc", { enum: ["amc", "gmc"] }), ref: str("row id or AMC/OSF number") }, ["kind", "ref"]),
    annotations: { readOnlyHint: true },
    run: async (t, a) => {
      const d = await t.load(), r = findJob(d, a.kind, a.ref);
      const duties = d.duties.filter((x) => x.ref === a.kind + "|" + r.id).map((x) => ({ date: x.date, technicians: names(d, x.techIds), remarks: x.remarks || "" }));
      return { ...(a.kind === "amc" ? amcOut(d, r, true) : gmcOut(d, r, true)), duties };
    },
  },
  {
    name: "update_amc",
    description: "Change an AMC row. Only the fields you pass are changed. Completed needs an SR no or report Submitted. Confirm with the user before calling.",
    inputSchema: S({
      ref: str("row id or AMC no"), status: str(AMC_STATUS.join(" | ")), schedDate: str("YYYY-MM-DD"), doneDate: str("YYYY-MM-DD"),
      srNo: str("service report no, e.g. SF/16659"), jccNo: str("JCC no"), report: str(REPORT.join(" | ")), qtn: str(QTN.join(" | ")),
      doneBy: str("completed by"), technicians: strs("technician names (replaces the list)"), notes: str("replaces notes"),
      appendNote: str("added on a new line to notes"), location: str(LOCATIONS.join(" | ")),
    }, ["ref"]),
    run: async (t, a) => {
      const d = await t.load(), cur = findJob(d, "amc", a.ref), r = { ...cur };
      const set = (k, v) => { if (v !== undefined) r[k] = v; };
      set("status", pickEnum(a.status, AMC_STATUS, "status"));
      set("schedDate", pickDate(a.schedDate, "schedDate"));
      set("doneDate", pickDate(a.doneDate, "doneDate"));
      set("report", pickEnum(a.report, REPORT, "report"));
      set("qtn", pickEnum(a.qtn, QTN, "qtn"));
      set("location", pickEnum(a.location, LOCATIONS, "location"));
      ["srNo", "jccNo", "doneBy", "notes"].forEach((k) => set(k, a[k]));
      if (a.appendNote) r.notes = (r.notes ? r.notes + "\n" : "") + a.appendNote;
      if (a.technicians) r.techs = resolveTechs(d, a.technicians);
      if (r.status === "Completed") {
        const e = completeErr("amc", r); if (e) throw new UserError(e);
        if (!r.doneDate) r.doneDate = todayRiyadh();
      }
      await t.save({ amc: [r] });
      return { saved: true, row: amcOut(d, r, true) };
    },
  },
  {
    name: "update_gmc",
    description: "Change a GMC / OSF job. Only the fields you pass are changed. Completed needs a JCC no. Confirm with the user before calling.",
    inputSchema: S({
      ref: str("row id or OSF no"), status: str(GMC_STATUS.join(" | ")), schedDate: str("YYYY-MM-DD"), doneDate: str("YYYY-MM-DD"),
      jccNo: str("JCC no"), jccDate: str("YYYY-MM-DD"), report: str(REPORT.join(" | ")), qtn: str(QTN.join(" | ")),
      doneBy: str("completed by"), technicians: strs("technician names (replaces the list)"),
      progress: str("progress remark, technicians can see it"), remarks: str("private remarks, replaces"),
      appendRemark: str("added on a new line to private remarks"), desc: str("job description"), month: str("YYYY-MM"),
      location: str(LOCATIONS.join(" | ")),
    }, ["ref"]),
    run: async (t, a) => {
      const d = await t.load(), cur = findJob(d, "gmc", a.ref), r = { ...cur };
      const set = (k, v) => { if (v !== undefined) r[k] = v; };
      set("status", pickEnum(a.status, GMC_STATUS, "status"));
      set("schedDate", pickDate(a.schedDate, "schedDate"));
      set("doneDate", pickDate(a.doneDate, "doneDate"));
      set("jccDate", pickDate(a.jccDate, "jccDate"));
      set("report", pickEnum(a.report, REPORT, "report"));
      set("qtn", pickEnum(a.qtn, QTN, "qtn"));
      set("location", pickEnum(a.location, LOCATIONS, "location"));
      if (a.month !== undefined && !isMonth(a.month)) throw new UserError("month must be YYYY-MM");
      ["jccNo", "doneBy", "progress", "remarks", "desc", "month"].forEach((k) => set(k, a[k]));
      if (a.appendRemark) r.remarks = (r.remarks ? r.remarks + "\n" : "") + a.appendRemark;
      if (a.technicians) r.techs = resolveTechs(d, a.technicians);
      if (r.status === "Completed") {
        const e = completeErr("gmc", r); if (e) throw new UserError(e);
        if (!r.doneDate) r.doneDate = todayRiyadh();
      }
      await t.save({ gmc: [r] });
      return { saved: true, row: gmcOut(d, r, true) };
    },
  },
  {
    name: "add_gmc",
    description: "Log a new GMC / OSF job. Confirm with the user before calling.",
    inputSchema: S({
      gmcNo: str("OSF / GMC no; a bare number gets P in front"), client: str("client group"), site: str("client / site as written"),
      desc: str("job description"), scope: str("detailed scope"), month: str("YYYY-MM, default this month"), schedDate: str("YYYY-MM-DD"),
      status: str(GMC_STATUS.join(" | ")), qtn: str(QTN.join(" | ")), technicians: strs("technician names"),
      location: str(LOCATIONS.join(" | ")), remarks: str("private remarks"),
    }, ["gmcNo", "client"]),
    run: async (t, a) => {
      const d = await t.load(), no = gmcNorm(a.gmcNo);
      const dup = d.gmc.find((x) => String(x.gmcNo).toUpperCase() === no);
      if (dup) throw new UserError(`${no} already exists (id ${dup.id}, ${dup.client}, ${dup.status}). Use update_gmc instead.`);
      if (a.month && !isMonth(a.month)) throw new UserError("month must be YYYY-MM");
      const r = { id: uid(), month: a.month || todayRiyadh().slice(0, 7), gmcNo: no, clientRaw: a.site || a.client, client: a.client,
        desc: a.desc || "", scope: a.scope || "", jccNo: "", jccDate: "", doneBy: "", status: pickEnum(a.status || "Open", GMC_STATUS, "status"),
        report: "Not submitted", qtn: pickEnum(a.qtn || "To be sent", QTN, "qtn"), schedDate: pickDate(a.schedDate || "", "schedDate"), doneDate: "",
        techs: a.technicians ? resolveTechs(d, a.technicians) : [], remind: 1, remarks: a.remarks || "", progress: "",
        location: a.location ? pickEnum(a.location, LOCATIONS, "location") : "", items: [] };
      if (r.status === "Completed") throw new UserError("A new job cannot start as Completed: add it, then update with the JCC no.");
      await t.save({ gmc: [r] });
      return { saved: true, row: gmcOut(d, r, true) };
    },
  },
  {
    name: "add_amc",
    description: "Add one AMC service visit to a month. Confirm with the user before calling.",
    inputSchema: S({
      amcNo: str("AMC contract no"), site: str("site name"), system: str("system, e.g. Fire Alarm, FM-200"), serviceNo: str("e.g. 1st Serv"),
      client: str("client group, default = site"), month: str("YYYY-MM, default this month"), schedDate: str("YYYY-MM-DD"),
      technicians: strs("technician names"), location: str(LOCATIONS.join(" | ")), notes: str("notes"),
    }, ["amcNo", "site"]),
    run: async (t, a) => {
      const d = await t.load();
      if (a.month && !isMonth(a.month)) throw new UserError("month must be YYYY-MM");
      const r = { id: uid(), month: a.month || todayRiyadh().slice(0, 7), contractId: "", amcNo: String(a.amcNo), site: a.site, system: a.system || "",
        serviceNo: a.serviceNo || "1st Serv", client: a.client || a.site, location: a.location ? pickEnum(a.location, LOCATIONS, "location") : "",
        freq: "Quarterly", contractStatus: "Active", status: "Open", schedDate: pickDate(a.schedDate || "", "schedDate"), doneDate: "",
        report: "Not submitted", qtn: "Not required", techs: a.technicians ? resolveTechs(d, a.technicians) : [], srNo: "", jccNo: "",
        doneBy: "", techText: "", remind: 1, notes: a.notes || "", progress: "" };
      const c = d.contracts.find((x) => String(x.amcNo) === r.amcNo);
      if (c) r.contractId = c.id;
      await t.save({ amc: [r] });
      return { saved: true, row: amcOut(d, r, true) };
    },
  },
  {
    name: "list_duties",
    description: "Duty schedule: who is assigned where, between two dates (default today and tomorrow).",
    inputSchema: S({ from: str("YYYY-MM-DD"), to: str("YYYY-MM-DD"), technician: str("name") }),
    annotations: { readOnlyHint: true },
    run: async (t, a) => {
      const d = await t.load(), from = a.from || todayRiyadh();
      const to = a.to || new Date(Date.parse(from) + 864e5).toISOString().slice(0, 10);
      let L = d.duties.filter((x) => x.date >= from && x.date <= to);
      if (a.technician) L = L.filter((x) => names(d, x.techIds).some((n) => hit(n, a.technician)));
      const busy = {}; L.forEach((x) => (x.techIds || []).forEach((i) => { busy[x.date + i] = 1; }));
      const days = {};
      L.sort((x, y) => (x.date < y.date ? -1 : 1)).forEach((x) => {
        (days[x.date] = days[x.date] || []).push({ id: x.id, activity: x.activity, site: x.siteText, location: x.location || "",
          technicians: names(d, x.techIds), remarks: x.remarks || "", job: x.ref || "" });
      });
      const free = {};
      for (let dt = from; dt <= to; dt = new Date(Date.parse(dt) + 864e5).toISOString().slice(0, 10)) {
        free[dt] = d.techs.filter((tc) => tc.active !== false && !busy[dt + tc.id]).map((tc) => tc.name);
        if (Object.keys(free).length > 31) break;
      }
      return { from, to, days, unassigned: free };
    },
  },
  {
    name: "assign_duty",
    description: "Put technicians on a job for a date (adds a duty row). Link it to an AMC/GMC with kind+ref, or give siteText for anything else. Confirm with the user before calling.",
    inputSchema: S({
      date: str("YYYY-MM-DD"), technicians: strs("technician names"), kind: str("amc or gmc", { enum: ["amc", "gmc"] }),
      ref: str("row id or AMC/OSF no"), siteText: str("site / job text when not linked"), activity: str(ACTIVITIES.join(" | ")),
      location: str(LOCATIONS.join(" | ")), remarks: str("remarks"),
    }, ["date", "technicians"]),
    run: async (t, a) => {
      const d = await t.load();
      if (!isDate(a.date)) throw new UserError("date must be YYYY-MM-DD");
      const ids = resolveTechs(d, a.technicians);
      if (!ids.length) throw new UserError("Give at least one technician.");
      const rec = { id: uid(), date: a.date, ref: "", siteText: a.siteText || "", activity: "Site Visit", location: "", techIds: ids, remarks: a.remarks || "" };
      const up = { duties: [rec] };
      if (a.kind && a.ref) {
        const r = findJob(d, a.kind, a.ref);
        rec.ref = a.kind + "|" + r.id;
        rec.activity = a.kind === "amc" ? "AMC" : "GMC";
        rec.siteText = a.siteText || (a.kind === "amc" ? r.amcNo + " · " + r.site : r.gmcNo + " · " + (r.clientRaw || r.client || ""));
        rec.location = r.location || "";
        const r2 = { ...r, techs: ids }; if (!r2.schedDate) r2.schedDate = a.date;
        up[a.kind] = [r2];
      } else if (!rec.siteText && !["Leave", "Office"].includes(a.activity)) {
        throw new UserError("Give kind + ref for an AMC/GMC job, or siteText.");
      }
      if (a.activity) rec.activity = pickEnum(a.activity, ACTIVITIES, "activity");
      if (a.location) rec.location = pickEnum(a.location, LOCATIONS, "location");
      const clash = d.duties.filter((x) => x.date === a.date && (x.techIds || []).some((i) => ids.includes(i)));
      await t.save(up);
      return { saved: true, duty: { ...rec, technicians: names(d, ids) },
        warning: clash.length ? "Already on another duty that day: " + clash.map((x) => names(d, x.techIds.filter((i) => ids.includes(i))).join(", ") + " at " + x.siteText).join("; ") : undefined };
    },
  },
  {
    name: "remove_duty",
    description: "Delete one duty row by id (from list_duties). Confirm with the user before calling.",
    inputSchema: S({ id: str("duty id") }, ["id"]),
    annotations: { destructiveHint: true },
    run: async (t, a) => {
      const d = await t.load(), x = d.duties.find((y) => y.id === a.id);
      if (!x) throw new UserError("No duty with that id.");
      await t.save({}, { duties: [a.id] });
      return { removed: true, duty: { date: x.date, site: x.siteText, technicians: names(d, x.techIds) } };
    },
  },
  {
    name: "list_technicians",
    description: "Technician roster with ids, trade and active flag.",
    inputSchema: S({ includeInactive: { type: "boolean" } }),
    annotations: { readOnlyHint: true },
    run: async (t, a) => {
      const d = await t.load();
      return d.techs.filter((x) => a.includeInactive || x.active !== false).map((x) => ({ id: x.id, name: x.name, trade: x.trade || "", active: x.active !== false }));
    },
  },
  {
    name: "list_oncall",
    description: "On-call / breakdown calls. Closed calls hidden unless includeClosed.",
    inputSchema: S({ month: str("YYYY-MM"), includeClosed: { type: "boolean" }, search: str("free text") }),
    annotations: { readOnlyHint: true },
    run: async (t, a) => {
      const d = await t.load();
      let L = d.oncall;
      if (!a.includeClosed) L = L.filter((x) => x.status !== "Closed");
      if (a.month) L = L.filter((x) => String(x.date || "").slice(0, 7) === a.month);
      if (a.search) L = L.filter((x) => Object.values(x).some((v) => typeof v === "string" && hit(v, a.search)));
      return L.map((x) => { const o = { ...x }; delete o.mod; o.technicians = names(d, x.techs || x.techIds); return o; });
    },
  },
  {
    name: "notes",
    description: "Read the supervisor's notes / reminders, or add one (text), or tick one done (doneId).",
    inputSchema: S({ text: str("new note to add"), kind: str("note kind, default note"), doneId: str("note id to mark done"), includeDone: { type: "boolean" } }),
    run: async (t, a) => {
      const d = await t.load();
      if (a.text) {
        const n = { id: uid(), text: a.text, kind: a.kind || "note", done: false, created: todayRiyadh() };
        await t.save({ notes: [n] });
        return { added: n };
      }
      if (a.doneId) {
        const n = d.notes.find((x) => x.id === a.doneId);
        if (!n) throw new UserError("No note with that id.");
        await t.save({ notes: [{ ...n, done: true }] });
        return { done: true, id: n.id };
      }
      return d.notes.filter((x) => a.includeDone || !x.done).map((x) => ({ id: x.id, text: x.text, kind: x.kind, created: x.created, done: !!x.done }));
    },
  },
  {
    name: "tools_status",
    description: "Main tools (e.g. Smoke Test Kit): who holds each one now, plus recent technician job/tool updates from the technician app.",
    inputSchema: S({ days: { type: "number", description: "how many days of technician updates, default 7" } }),
    annotations: { readOnlyHint: true },
    run: async (t, a) => {
      const r = await t.post({ action: "a_events" });
      if (!r || !r.ok) throw new UserError("Could not read technician data: " + ((r && r.error) || "no answer"));
      const cut = Date.now() - (a.days || 7) * 864e5;
      return { tools: r.tools, scriptVersion: r.version,
        recentUpdates: (r.events || []).filter((e) => e.ts >= cut).sort((x, y) => y.ts - x.ts).slice(0, 80)
          .map((e) => { const o = { ...e, when: new Date(e.ts).toISOString() }; delete o.ts; delete o.clientTs; return o; }) };
    },
  },
];

/* ---------------------------------------------------------------- MCP core */

const rpcOk = (id, result) => ({ jsonrpc: "2.0", id, result });
const rpcErr = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

export async function handleRpc(msg, env) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return rpcErr(msg && msg.id != null ? msg.id : null, -32600, "Invalid request");
  const isNote = msg.id === undefined || msg.id === null;
  const p = msg.params || {};
  switch (msg.method) {
    case "initialize": {
      const v = PROTOCOLS.includes(p.protocolVersion) ? p.protocolVersion : PROTOCOLS[0];
      return rpcOk(msg.id, { protocolVersion: v, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO,
        instructions: "GSSC (Gulf Safety & Security Co.) AMC/GMC field-service tracker. Dates are YYYY-MM-DD, Riyadh time. "
          + "Read with tracker_summary, list_amc, list_gmc, get_job, list_duties. Before any update/add/assign/remove call, "
          + "tell the user exactly what will change and wait for a yes. Never invent ids, OSF numbers, SR or JCC numbers." });
    }
    case "ping": return rpcOk(msg.id, {});
    case "tools/list":
      return rpcOk(msg.id, { tools: TOOLS.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, ...(annotations ? { annotations } : {}) })) });
    case "tools/call": {
      const tool = TOOLS.find((x) => x.name === p.name);
      if (!tool) return rpcErr(msg.id, -32602, "Unknown tool: " + p.name);
      try {
        const out = await tool.run(new Tracker(env), p.arguments || {});
        return rpcOk(msg.id, { content: [{ type: "text", text: JSON.stringify(out, null, 1) }] });
      } catch (e) {
        const text = e instanceof UserError ? e.message : "Error: " + (e && e.message ? e.message : String(e));
        return rpcOk(msg.id, { isError: true, content: [{ type: "text", text }] });
      }
    }
    default:
      if (isNote) return null;
      return rpcErr(msg.id, -32601, "Method not found: " + msg.method);
  }
}

function safeEq(a, b) {
  a = String(a || ""); b = String(b || "");
  if (!a || !b || a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};
const jres = (o, status) => new Response(o == null ? null : JSON.stringify(o), {
  status: status || 200, headers: { ...CORS, ...(o == null ? {} : { "Content-Type": "application/json" }) } });

export async function handleRequest(request, env) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const parts = url.pathname.split("/").filter(Boolean);
  if (!parts.length) return new Response("GSSC Tracker MCP server is running. Connect to /mcp/<token>.", { headers: { "Content-Type": "text/plain" } });
  if (parts[0] !== "mcp" || parts.length > 2) return jres({ error: "not found" }, 404);
  if (!env.MCP_TOKEN || String(env.MCP_TOKEN).length < 16) return jres({ error: "MCP_TOKEN is not set (16+ characters)" }, 500);
  const bearer = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!safeEq(parts[1] || bearer, env.MCP_TOKEN)) return jres({ error: "unauthorized" }, 401);
  if (request.method === "GET") return jres({ error: "This server does not stream; use POST." }, 405);
  if (request.method === "DELETE") return jres(null, 204);
  if (request.method !== "POST") return jres({ error: "method not allowed" }, 405);
  let body;
  try { body = await request.json(); } catch (e) { return jres(rpcErr(null, -32700, "Parse error"), 400); }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handleRpc(m, env)))).filter(Boolean);
    return out.length ? jres(out) : jres(null, 202);
  }
  const out = await handleRpc(body, env);
  return out ? jres(out) : jres(null, 202);
}

export default { fetch: (request, env) => handleRequest(request, env) };
