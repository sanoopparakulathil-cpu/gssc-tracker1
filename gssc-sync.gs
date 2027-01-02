/**
 * GSSC AMC / GMC Tracker — sync server + Claude agent
 * Gulf Safety & Security Co. Ltd.
 *
 * This little script is what lets your phone and your laptop share one list.
 * It keeps gssc-tracker-data.json plus a folder called GSSC Tracker Reports,
 * holding your uploaded service reports and site photos, in your own Drive.
 * Nobody else can see it. Setup takes about three minutes — see SYNC-SETUP.txt.
 *
 * STEP 1 of the setup: change the line below to your own long secret key.
 *        Use letters and numbers, at least 20 characters, no spaces.
 */
var KEY = "CHANGE-THIS-TO-A-LONG-SECRET-abc123xyz789";

/**
 * STEP 2 (only if you want the Claude agent): paste your Anthropic API key
 *        between the quotes below. It starts with sk-ant- and is very long.
 *
 *        This is the ONLY place the key should ever be written. It stays inside
 *        your own Google account. Never put it in index.html and never upload it
 *        to GitHub — that page is public and the key would be stolen and spent.
 *
 *        Leave it as it is if you are not using the agent yet. Everything else
 *        keeps working.
 */
var CLAUDE_KEY = "";
var CLAUDE_MODEL = "claude-sonnet-5";

/* Bump this whenever you paste in a new copy of the script. The app can read it
   back, so you can tell at a glance whether your deployment is up to date. */
var SCRIPT_VERSION = "2027-01-02-give-tool";

var FILE_NAME = "gssc-tracker-data.json";


function getFile_() {
  var it = DriveApp.getFilesByName(FILE_NAME);
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed()) return f;
  }
  return DriveApp.createFile(FILE_NAME, JSON.stringify({ updatedAt: 0, data: null }), MimeType.PLAIN_TEXT);
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o))
    .setMimeType(ContentService.MimeType.JSON);
}

/* the app reads the shared list */
function doGet(e) {
  try {
    if (e && e.parameter && e.parameter.mcp !== undefined) return mcpHttp_(e, "GET");
    if (e && e.parameter && e.parameter.ics) {
      if (String(e.parameter.ics) !== icsToken_()) {
        return ContentService.createTextOutput("wrong token");
      }
      return ContentService.createTextOutput(icsFeed_()).setMimeType(ContentService.MimeType.ICAL);
    }
    if (String((e && e.parameter && e.parameter.key) || "") !== KEY) {
      return json_({ ok: false, error: "wrong key" });
    }
    var txt = getFile_().getBlob().getDataAsString() || "{}";
    var o;
    try { o = JSON.parse(txt); } catch (err) { o = { updatedAt: 0, data: null }; }
    return json_({ ok: true, updatedAt: o.updatedAt || 0, data: o.data || null });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

/* ---- live calendar feed: phones subscribe to this and show each site on its day ---- */
function icsToken_() {
  var pr = PropertiesService.getScriptProperties();
  var t = pr.getProperty("ICS_TOKEN");
  if (!t) {
    t = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "").slice(0, 8);
    pr.setProperty("ICS_TOKEN", t);
  }
  return t;
}
function icsEsc_(x) {
  return String(x == null ? "" : x).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}
function icsDate_(iso) { return String(iso).replace(/-/g, ""); }
function icsNext_(iso) {
  var p = String(iso).split("-");
  var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + 1));
  return d.getUTCFullYear() + ("0" + (d.getUTCMonth() + 1)).slice(-2) + ("0" + d.getUTCDate()).slice(-2);
}
function icsFeed_() {
  var txt = getFile_().getBlob().getDataAsString() || "{}";
  var o; try { o = JSON.parse(txt); } catch (err) { o = {}; }
  var d = o.data || {};
  var techs = {}; (d.techs || []).forEach(function (t) { techs[t.id] = t.name; });
  var names = function (ids) { return (ids || []).map(function (i) { return techs[i] || ""; }).filter(Boolean).join(", "); };
  var now = new Date();
  var from = Utilities.formatDate(new Date(now.getTime() - 30 * 86400000), "Asia/Riyadh", "yyyy-MM-dd");
  var stamp = Utilities.formatDate(now, "UTC", "yyyyMMdd'T'HHmmss'Z'");
  var L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//GSSC//Tracker//EN", "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH", "X-WR-CALNAME:GSSC Schedule", "X-WR-TIMEZONE:Asia/Riyadh",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"];
  var ev = function (id, date, title, desc) {
    if (!date || String(date) < from) return;
    L.push("BEGIN:VEVENT", "UID:" + id + "@gssc-tracker", "DTSTAMP:" + stamp,
      "DTSTART;VALUE=DATE:" + icsDate_(date), "DTEND;VALUE=DATE:" + icsNext_(date),
      "SUMMARY:" + icsEsc_(title));
    if (desc) L.push("DESCRIPTION:" + icsEsc_(desc));
    L.push("END:VEVENT");
  };
  var dutyRef = {};
  (d.duties || []).forEach(function (x) {
    if (x.ref) dutyRef[x.ref] = 1;
    var who = names(x.techIds);
    ev("duty-" + x.id, x.date, (x.activity || "Duty") + " \u00b7 " + (x.siteText || "") + (who ? " (" + who + ")" : ""), x.remarks || "");
  });
  (d.amc || []).forEach(function (a) {
    if (a.status === "Completed" || a.status === "Cancelled" || dutyRef["amc|" + a.id]) return;
    ev("amc-" + a.id, a.schedDate, "AMC " + (a.amcNo || "") + " \u00b7 " + (a.site || "") + (a.serviceNo ? " (" + a.serviceNo + ")" : ""), names(a.techs));
  });
  (d.gmc || []).forEach(function (g) {
    if (g.status === "Completed" || g.status === "Cancelled" || dutyRef["gmc|" + g.id]) return;
    ev("gmc-" + g.id, g.schedDate, "GMC " + (g.gmcNo || "") + " \u00b7 " + (g.client || ""), names(g.techs) + " " + String(g.desc || "").slice(0, 120));
  });
  L.push("END:VCALENDAR");
  return L.join("\r\n");
}

/* the app uploads a service report or a site photo */
function saveFile_(body) {
  var folders = DriveApp.getFoldersByName("GSSC Tracker Reports");
  var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder("GSSC Tracker Reports");
  var bytes = Utilities.base64Decode(body.data);
  var blob = Utilities.newBlob(bytes, body.mime || "application/octet-stream", body.name || "report");
  var f = folder.createFile(blob);
  return json_({ ok: true, id: f.getId(), url: f.getUrl() });
}



/* ---------------------------------------------------------------
   The Claude agent. The app never holds the API key — it asks this
   script, and this script talks to Anthropic.
   --------------------------------------------------------------- */

function claudeCall_(messages, system, maxTokens) {
  if (!CLAUDE_KEY) {
    return { ok: false, error: "No Claude key set. Open this script and paste your key into CLAUDE_KEY near the top." };
  }
  var payload = {
    model: CLAUDE_MODEL,
    max_tokens: maxTokens || 1200,
    messages: messages
  };
  if (system) payload.system = system;

  var res = UrlFetchApp.fetch("https://api.anthropic.com/v1/messages", {
    method: "post",
    contentType: "application/json",
    headers: {
      "x-api-key": CLAUDE_KEY,
      "anthropic-version": "2023-06-01"
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  var code = res.getResponseCode();
  var txt = res.getContentText();
  if (code !== 200) {
    var msg = "Claude refused the request (" + code + ").";
    if (code === 401) msg = "The Claude key is wrong or has been deleted. Check CLAUDE_KEY in this script.";
    if (code === 400 && txt.indexOf("credit") > -1) msg = "Your Anthropic balance has run out. Top it up at platform.claude.com.";
    if (code === 429) msg = "Too many requests at once. Wait a moment and try again.";
    if (code === 529) msg = "Claude is busy right now. Try again in a minute.";
    return { ok: false, error: msg, detail: txt.slice(0, 300) };
  }

  var out;
  try { out = JSON.parse(txt); } catch (err) { return { ok: false, error: "Could not read Claude's reply." }; }
  var text = "";
  (out.content || []).forEach(function (b) { if (b.type === "text") text += b.text; });
  return {
    ok: true,
    text: text,
    usage: out.usage || null
  };
}

/* the app asks a question about a site, sending its own records along */
function claudeAsk_(body) {
  var system = "You are a assistant for a fire-safety maintenance supervisor at Gulf Safety and Security Co. Ltd "
    + "in Saudi Arabia. You are given his own AMC, GMC, on-call and duty records as JSON. "
    + "Answer only from those records. If the records do not contain the answer, say so plainly - "
    + "do not guess and do not invent site names, dates or SR numbers. "
    + "Keep answers short and direct. Dates in the records are YYYY-MM-DD; write them back as DD-Mon-YYYY.";
  var msg = "Here are my records:\n\n" + (body.context || "{}")
    + "\n\nMy question: " + (body.question || "");
  return json_(claudeCall_([{ role: "user", content: msg }], system, 1000));
}

/* the agent turns an instruction into a short list of changes; the app asks
   the supervisor to confirm before anything is applied */
function claudeAct_(body) {
  var system = "You turn a maintenance supervisor's spoken instruction into changes in his tracker app. "
    + "You are given his open jobs (with ids), technician names and today's date. "
    + "Reply with ONLY a JSON object, no other text: {\"say\":\"one short sentence\",\"actions\":[...]}. "
    + "Allowed actions: "
    + "{\"type\":\"note\",\"text\":\"...\"} ; "
    + "{\"type\":\"set_status\",\"kind\":\"amc|gmc\",\"id\":\"...\",\"status\":\"...\"} ; "
    + "{\"type\":\"set_date\",\"kind\":\"amc|gmc\",\"id\":\"...\",\"date\":\"YYYY-MM-DD\"} ; "
    + "{\"type\":\"set_progress\",\"id\":\"gmc id\",\"text\":\"...\"} ; "
    + "{\"type\":\"assign_duty\",\"kind\":\"amc|gmc\",\"id\":\"...\",\"date\":\"YYYY-MM-DD\",\"techs\":[\"technician name\"]}. "
    + "Use only ids and technician names that appear in the data. Never invent an id. "
    + "If the instruction is unclear or matches no record, return an empty actions list and say what you need in \"say\". "
    + "Resolve words like today, tomorrow, Sunday using the given today date (week starts Sunday in Saudi Arabia).";
  var msg = "Data:\n" + (body.context || "{}") + "\n\nInstruction: " + (body.question || "");
  var r = claudeCall_([{ role: "user", content: msg }], system, 1000);
  if (!r.ok) return json_(r);
  var t = String(r.text || "").replace(/^[\s\S]*?(\{)/, "$1").replace(/\}[^}]*$/, "}");
  var out;
  try { out = JSON.parse(t); } catch (err) {
    return json_({ ok: false, error: "The agent's reply could not be understood. Try saying it again." });
  }
  return json_({ ok: true, say: out.say || "", actions: out.actions || [] });
}

/* the app sends a photo of a service report to be read */
function claudeRead_(body) {
  var system = "You read photographs of fire-safety service reports and job sheets. "
    + "The photo may be angled, shadowed or partly blurred - read whatever you can. "
    + "Partial readings are useful: fill in every field you can make out, even if others are unreadable. "
    + "Reply with ONE JSON object and nothing else - no explanation, no markdown fences. "
    + "Use these keys: seen, srNo, jccNo, jccDate, date, site, amcNo, gmcNo, system, technicians, status, remarks. "
    + "seen is a short plain-English description of what the picture actually shows - for example "
    + "'a printed GSSC service report, clear' or 'a dark blurred photo, no text legible' or "
    + "'a screenshot of a phone app'. Always fill in seen, even when every other field is blank. "
    + "srNo is the service report number, often written SR No or SF/ followed by digits. "
    + "jccNo is the Job Completion Certificate number, often written JCC No, JCC, or Job Completion Certificate. "
    + "jccDate is the date on that certificate, if a separate one is shown. "
    + "amcNo is a five digit contract number such as 70099 or 60134. "
    + "gmcNo is a job number usually written with a leading P, such as P80098. "
    + "date is the date the service was carried out. All dates must be YYYY-MM-DD. "
    + "technicians must be an array of names. "
    + "status must be one of: Completed, Ongoing, On Hold, Open. "
    + "Use an empty string for anything you cannot read clearly. Never guess a number you cannot see.";
  var content = [
    { type: "image", source: { type: "base64", media_type: body.mime || "image/jpeg", data: body.data } },
    { type: "text", text: "Read this service report and return the JSON object. Fill in every field you can make out." }
  ];
  var kb = Math.round(String(body.data || "").length / 1365);
  var r = claudeCall_([{ role: "user", content: content }], system, 800);
  if (!r.ok) { r.sentKb = kb; return json_(r); }
  var clean = String(r.text || "").replace(/```json/g, "").replace(/```/g, "").trim();
  var fields = null;
  try { fields = JSON.parse(clean); } catch (err) {
    return json_({ ok: false, error: "Claude replied with something that was not a set of fields.",
      raw: clean.slice(0, 300), sentKb: kb, mime: body.mime || "" });
  }
  return json_({ ok: true, fields: fields, usage: r.usage, sentKb: kb,
    mime: body.mime || "", raw: clean.slice(0, 300) });
}

/* diagnostic: ask Claude to say what it can actually see in the picture */
function claudeLook_(body) {
  var content = [
    { type: "image", source: { type: "base64", media_type: body.mime || "image/jpeg", data: body.data } },
    { type: "text", text: "Describe what you see in this image in two or three sentences. "
      + "Is it a document? Is any text legible? If you can read any text at all, quote a few words of it." }
  ];
  var r = claudeCall_([{ role: "user", content: content }], "", 400);
  r.sentKb = Math.round(String(body.data || "").length / 1365);
  return json_(r);
}


/* ===============================================================
   TECHNICIAN ACCESS
   Technicians never get the secret KEY. They log in with their name
   and a PIN that only you set. The script gives them four things only:
   see their own jobs, start / complete a job (JCC number compulsory),
   take out / return a tool, and see who holds each tool.
   Their updates go in a separate file (gssc-tech-data.json), so they can
   never overwrite your AMC / GMC lists.
   =============================================================== */
var TECH_FILE = "gssc-tech-data.json";
var DEFAULT_TOOLS = ["Smoke Test Kit"];
var MAX_FAILS = 5;
var LOCK_MIN = 15;
var TZ = "Asia/Riyadh";

function newId_() { return Utilities.getUuid().replace(/-/g, "").slice(0, 8); }

function techLoad_() {
  var it = DriveApp.getFilesByName(TECH_FILE), f = null;
  while (it.hasNext()) { var c = it.next(); if (!c.isTrashed()) { f = c; break; } }
  var d = null;
  if (f) { try { d = JSON.parse(f.getBlob().getDataAsString() || "{}"); } catch (err) { d = null; } }
  if (!d || typeof d !== "object") d = {};
  if (!d.pins) d.pins = {};
  if (!d.events) d.events = [];
  if (!d.tpls) d.tpls = [];
  if (!d.forms) d.forms = [];
  if (!d.sites) d.sites = {};
  if (!d.sd) d.sd = {};
  if (!d.mrls) d.mrls = [];
  if (!d.photos) d.photos = {};
  if (!d.equip) d.equip = [];
  if (!d.equipSchema) d.equipSchema = null;
  if (!d.tools || !d.tools.length) {
    d.tools = DEFAULT_TOOLS.map(function (n) { return { id: newId_(), name: n }; });
  }
  if (!f) f = DriveApp.createFile(TECH_FILE, JSON.stringify(d), MimeType.PLAIN_TEXT);
  return { f: f, d: d };
}

function techSave_(h) {
  var cut = Date.now() - 120 * 864e5;
  h.d.events = h.d.events.filter(function (e) { return e.ts >= cut; });
  if (h.d.events.length > 4000) h.d.events = h.d.events.slice(-4000);
  if (h.d.forms.length > 3000) h.d.forms = h.d.forms.slice(-3000);
  if (h.d.mrls.length > 2000) h.d.mrls = h.d.mrls.slice(-2000);
  var pk = Object.keys(h.d.photos);
  if (pk.length > 6000) pk.slice(0, pk.length - 6000).forEach(function (k) { delete h.d.photos[k]; });
  h.f.setContent(JSON.stringify(h.d));
}

function mainData_() {
  try {
    var o = JSON.parse(getFile_().getBlob().getDataAsString() || "{}");
    return o.data || {};
  } catch (err) { return {}; }
}

function dayStr_(offset) {
  return Utilities.formatDate(new Date(Date.now() + (offset || 0) * 864e5), TZ, "yyyy-MM-dd");
}

function hashPin_(salt, pin) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ":" + pin);
  return raw.map(function (b) { return ("0" + (b < 0 ? b + 256 : b).toString(16)).slice(-2); }).join("");
}

function findTech_(main, name) {
  var n = String(name || "").trim().toLowerCase();
  if (!n) return null;
  var list = main.techs || [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].active !== false && String(list[i].name || "").trim().toLowerCase() === n) return list[i];
  }
  return null;
}

/* returns {tech} when name + PIN are right, otherwise {error} */
function techAuth_(body, h, main) {
  var tech = findTech_(main, body.tech);
  if (!tech) return { error: "Name not found. Ask your supervisor." };
  var cache = CacheService.getScriptCache();
  var fk = "tf_" + tech.id;
  var n = Number(cache.get(fk) || 0);
  if (n >= MAX_FAILS) return { error: "Too many wrong PINs. Try again in " + LOCK_MIN + " minutes." };
  var p = h.d.pins[tech.id];
  if (!p) return { error: "No PIN set for you yet. Ask your supervisor." };
  if (hashPin_(p.salt, String(body.pin || "")) !== p.hash) {
    cache.put(fk, String(n + 1), LOCK_MIN * 60);
    return { error: "Wrong PIN. " + (MAX_FAILS - n - 1) + " tries left." };
  }
  cache.remove(fk);
  return { tech: tech };
}

/* who holds each tool right now, worked out from the event log */
function toolState_(d) {
  var held = {};
  d.events.forEach(function (e) {
    if (e.kind !== "tool") return;
    if (e.act === "out") held[e.toolId] = { techId: e.techId, tech: e.tech, since: e.ts, site: e.site || "" };
    else if (e.act === "return") delete held[e.toolId];
  });
  return d.tools.map(function (t) {
    var h = held[t.id];
    return { id: t.id, name: t.name, holder: h ? h.tech : "", holderId: h ? h.techId : "",
             since: h ? h.since : 0, site: h ? h.site : "" };
  });
}

/* latest job event for each duty */
function jobStatus_(d) {
  var m = {};
  d.events.forEach(function (e) {
    if (e.kind !== "job" || !e.dutyId) return;
    var k = e.dutyId + "|" + e.techId;
    var cur = m[k] || { status: "Pending", jcc: "", sr: "", started: 0, done: 0 };
    if (e.act === "start") { if (cur.status === "Pending") cur.status = "In Progress"; cur.started = e.ts; }
    if (e.act === "complete") { cur.status = "Completed"; cur.jcc = e.jcc || ""; cur.sr = e.sr || ""; cur.done = e.ts; }
    m[k] = cur;
  });
  return m;
}

function scopeItems_(txt) {
  return String(txt || "").split(/\r?\n|;/).map(function (x) { return x.trim(); })
    .filter(function (x) { return x; }).slice(0, 40);
}

function jobInfo_(main, duty) {
  var out = { info: "", items: [] };
  var ref = String(duty.ref || "");
  var bar = ref.indexOf("|");
  if (bar < 0) return out;
  var kind = ref.slice(0, bar), id = ref.slice(bar + 1), i;
  if (kind === "gmc") {
    var G = main.gmc || [];
    for (i = 0; i < G.length; i++) if (G[i].id === id) {
      out.info = "GMC " + (G[i].gmcNo || "") + " · " + (G[i].client || "") + (G[i].desc ? " — " + G[i].desc : "");
      out.items = scopeItems_(G[i].scope);
    }
  } else if (kind === "amc") {
    var A = main.amc || [];
    for (i = 0; i < A.length; i++) if (A[i].id === id) {
      out.info = "AMC " + (A[i].amcNo || "") + " · " + (A[i].site || "") + (A[i].serviceNo ? " (" + A[i].serviceNo + ")" : "")
        + (A[i].system ? " · " + A[i].system : "");
    }
  } else if (kind === "call") {
    var C = main.oncall || [];
    for (i = 0; i < C.length; i++) if (C[i].id === id) out.info = "CALL · " + (C[i].client || "") + (C[i].issue ? " — " + C[i].issue : "");
  }
  return out;
}

/* where each AMC / GMC row stands: Submitted -> (supervisor) Completed / Balance Work / Returned */
function rowState_(h) {
  var m = {};
  h.d.events.slice().sort(function (a, b) { return a.ts - b.ts; }).forEach(function (e) {
    var k = e.rowKind + "|" + e.rowId;
    if (e.kind === "row") m[k] = { st: "Submitted", sub: e, ver: null };
    else if (e.kind === "verify" && m[k]) {
      m[k].ver = e;
      m[k].st = e.ok ? (m[k].sub.result === "partial" ? "Balance Work" : "Completed") : "Returned";
    }
  });
  return m;
}

function rowFields_(s) {
  if (!s) return { doneDate: "", jcc: "", by: "", remaining: "", note: "", comment: "", at: 0, result: "" };
  return { doneDate: s.sub.doneDate || "", jcc: s.sub.jcc || "", by: s.sub.tech || "", remaining: s.sub.remaining || "",
    note: s.sub.note || "", comment: (s.ver && !s.ver.ok) ? (s.ver.comment || "") : "", at: s.sub.ts, result: s.sub.result || "complete" };
}

/* the full AMC and GMC lists a technician can see and update. No prices or quotation data are ever sent. */
function listsFor_(main, h) {
  var rs = rowState_(h);
  var cur = String(main.curMonth || dayStr_(0).slice(0, 7));
  var amc = [], gmc = [];
  (main.amc || []).forEach(function (a) {
    var s = rs["amc|" + a.id], m = String(a.month || "");
    var fin = a.status === "Completed" || (s && s.st === "Completed");
    if (a.status === "Cancelled") return;
    if (m !== cur && !(m < cur && !fin) && !s) return;
    var f = rowFields_(s);
    amc.push({ id: a.id, month: m, no: a.amcNo || "", site: a.site || "", system: a.system || "", serv: a.serviceNo || "",
      sched: a.schedDate || "", status: a.status === "Completed" ? "Completed" : (s ? s.st : (a.status || "Open")),
      doneDate: s ? f.doneDate : (a.doneDate || ""), jcc: s ? f.jcc : (a.jccNo || ""), by: s ? f.by : (a.doneBy || ""),
      sr: s ? (s.sub.sr || a.srNo || "") : (a.srNo || ""), remaining: f.remaining, note: f.note, comment: f.comment, result: f.result,
      progress: a.progress || "" });
  });
  (main.gmc || []).forEach(function (g) {
    var s = rs["gmc|" + g.id];
    var fin = g.status === "Completed" || (s && s.st === "Completed");
    if (fin && !s) return;   // completed GMC jobs are not shown to technicians
    var f = rowFields_(s);
    gmc.push({ id: g.id, month: String(g.month || ""), no: g.gmcNo || "", client: g.client || g.clientRaw || "", desc: g.desc || "",
      items: scopeItems_(g.scope), sched: g.schedDate || "", status: g.status === "Completed" ? "Completed" : (s ? s.st : (g.status || "Open")),
      doneDate: s ? f.doneDate : (g.doneDate || ""), jcc: s ? f.jcc : (g.jccNo || ""), by: s ? f.by : (g.doneBy || ""),
      remaining: f.remaining, note: f.note, comment: f.comment, result: f.result, progress: g.progress || "" });
  });
  amc.sort(function (a, b) { return a.site < b.site ? -1 : (a.site > b.site ? 1 : 0); });
  gmc.sort(function (a, b) { return a.no < b.no ? 1 : (a.no > b.no ? -1 : 0); });
  return { amc: amc.slice(0, 400), gmc: gmc.slice(0, 400) };
}

/* the duty roster for today and tomorrow, so technicians can see who is where and who is absent */
function teamDuty_(main) {
  var techs = (main.techs || []).filter(function (t) { return t.active !== false; }), name = {};
  techs.forEach(function (t) { name[t.id] = t.name; });
  return [dayStr_(0), dayStr_(1)].map(function (ds) {
    var rows = [], absent = [], busy = {};
    (main.duties || []).forEach(function (d) {
      if (d.date !== ds) return;
      var ids = d.techIds || [], names = ids.map(function (id) { return name[id] || ""; }).filter(function (x) { return x; });
      ids.forEach(function (id) { busy[id] = 1; });
      if (d.activity === "Leave") { absent = absent.concat(names); return; }
      rows.push({ techs: names, site: d.siteText || "", activity: d.activity || "", location: d.location || "" });
    });
    var free = techs.filter(function (t) { return !busy[t.id]; }).map(function (t) { return t.name; });
    return { date: ds, rows: rows, absent: absent, free: free };
  });
}

function techState_(tech, h, main) {
  var from = dayStr_(-3), to = dayStr_(1);
  var st = jobStatus_(h.d);
  var jobs = (main.duties || []).filter(function (x) {
    return x.date >= from && x.date <= to && (x.techIds || []).indexOf(tech.id) > -1;
  }).map(function (x) {
    var s = st[x.id + "|" + tech.id] || { status: "Pending", jcc: "", sr: "" };
    var inf = jobInfo_(main, x);
    return { id: x.id, date: x.date, site: x.siteText || "", activity: x.activity || "", location: x.location || "",
             remarks: x.remarks || "", ref: x.ref || "", info: inf.info, items: inf.items,
             status: s.status, jcc: s.jcc, sr: s.sr };
  }).sort(function (a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0); });
  var mine = h.d.events.filter(function (e) { return e.techId === tech.id && e.ts > Date.now() - 31 * 864e5; })
    .slice(-60).reverse();
  var L = listsFor_(main, h);
  return { ok: true, tech: tech.name, today: dayStr_(0), jobs: jobs, tools: toolState_(h.d), history: mine,
           sites: siteNames_(main), amc: L.amc, gmc: L.gmc, team: teamDuty_(main),
           tpls: h.d.tpls, siteData: h.d.sites,
           forms: h.d.forms.filter(function (f) { return f.techId === tech.id; }).slice(-40).reverse().map(formSum_),
           sdList: sdList_(h), mrls: h.d.mrls.filter(function (f) { return f.techId === tech.id; }).slice(-30).reverse().map(mrlSum_) };
}

/* ---------- checklists filled on the phone ---------- */
function formSum_(f) {
  return { id: f.id, site: f.site, tplId: f.tplId, tplName: f.tplName, date: f.date, svc: f.svc || "", status: f.status,
           tech: f.tech, ts: f.mod, done: f.done || 0, total: f.total || 0 };
}
/* ---------- site system data (filled once per site, kept, updated later) ---------- */
function sdList_(h) {
  var o = {};
  Object.keys(h.d.sd).forEach(function (k) { var r = h.d.sd[k]; o[k] = { mod: r.mod, by: r.by, n: r.n || 0 }; });
  return o;
}
function sdSave_(tech, h, ev) {
  var site = cleanStr_(ev.site, 120).trim();
  if (!site) return { error: "Choose the site." };
  var data = {}, n = 0, keys = Object.keys(ev.data || {});
  if (keys.length > 900) return { error: "Too much data." };
  keys.forEach(function (k) {
    if (!/^[a-z0-9]{2,30}$/.test(k)) return;
    var v = cleanStr_(ev.data[k], 200);
    if (v !== "") { data[k] = v; n++; }
  });
  var prev = h.d.sd[site];
  h.d.sd[site] = { data: data, by: tech.name, byId: tech.id, mod: Date.now(), n: n, first: prev ? prev.first : tech.name };
  techSave_(h);
  return { ok: true };
}

/* ---------- site equipment registers ----------
   The item list is owned by the admin app and pushed up here. Technicians
   add inspections against those items from their phones; the admin app pulls
   them back down. Each side only writes what it owns, so neither can quietly
   wipe the other's work. */

var EQUIP_CHK_KEYS = 24;      // most check fields any one register has
var EQUIP_KEEP     = 24;      // inspections kept per item

function equipClean_(v, n) { return cleanStr_(v, n || 120); }

function equipFindIdx_(d, id) {
  for (var i = 0; i < d.equip.length; i++) if (d.equip[i].id === id) return i;
  return -1;
}

/* admin sends its item list for one site (or all sites) */
function equipSchemaSave_(h, schema) {
  if (!schema || !schema.length) return 0;
  var clean = schema.slice(0, 20).map(function (K) {
    var f = function (list) {
      return (list || []).slice(0, 30).map(function (x) {
        var o = { k: equipClean_(x.k, 24), l: equipClean_(x.l, 80) };
        if (x.o && x.o.length) o.o = x.o.slice(0, 20).map(function (v) { return equipClean_(v, 60); });
        if (x.t) o.t = equipClean_(x.t, 8);
        if (x.ph) o.ph = equipClean_(x.ph, 60);
        return o;
      }).filter(function (o) { return /^[a-zA-Z0-9]{1,24}$/.test(o.k); });
    };
    return { k: equipClean_(K.k, 12), name: equipClean_(K.name, 60),
             unit: equipClean_(K.unit, 30), std: equipClean_(K.std, 40),
             id: f(K.id), chk: f(K.chk) };
  }).filter(function (K) { return /^[a-z]{2,12}$/.test(K.k) && K.chk.length; });
  if (!clean.length) return 0;
  h.d.equipSchema = clean;
  return clean.length;
}

function equipPush_(h, items, site) {
  if (!items || !items.length) {
    if (!site) return { error: "Nothing sent." };
  }
  var seen = {}, added = 0, updated = 0;
  (items || []).slice(0, 4000).forEach(function (raw) {
    var id = equipClean_(raw.id, 40);
    if (!/^[A-Za-z0-9_-]{4,40}$/.test(id)) return;
    var s = equipClean_(raw.site, 120).trim();
    var kind = equipClean_(raw.kind, 12);
    if (!s || !/^[a-z]{2,12}$/.test(kind)) return;
    seen[id] = 1;
    var rec = { id: id, site: s, kind: kind, insp: [] };
    Object.keys(raw).slice(0, 40).forEach(function (k) {
      if (k === "id" || k === "site" || k === "kind" || k === "insp") return;
      if (!/^[a-zA-Z0-9]{1,24}$/.test(k)) return;
      rec[k] = equipClean_(raw[k], 200);
    });
    var at = equipFindIdx_(h.d, id);
    if (at < 0) { h.d.equip.push(rec); added++; }
    else {
      // keep the inspections already on file, take the identity from the admin
      rec.insp = h.d.equip[at].insp || [];
      h.d.equip[at] = rec;
      updated++;
    }
  });
  // an item the admin removed from a site it sent in full should go here too
  var removed = 0;
  if (site) {
    h.d.equip = h.d.equip.filter(function (e) {
      if (e.site !== site) return true;
      if (seen[e.id]) return true;
      removed++; return false;
    });
  }
  techSave_(h);
  return { ok: true, added: added, updated: updated, removed: removed, total: h.d.equip.length };
}

/* one inspection, recorded against one or more items */
function equipInspect_(tech, h, ev) {
  var ids = (ev.ids || []).slice(0, 500).map(function (x) { return equipClean_(x, 40); })
    .filter(function (x) { return /^[A-Za-z0-9_-]{4,40}$/.test(x); });
  if (!ids.length) return { error: "Nothing chosen to record against." };
  var date = equipClean_(ev.date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > dayStr_(1)) return { error: "Check the inspection date." };

  var vals = {}, keys = Object.keys(ev.vals || {}).slice(0, EQUIP_CHK_KEYS);
  keys.forEach(function (k) {
    if (!/^[a-zA-Z0-9]{1,24}$/.test(k)) return;
    vals[k] = equipClean_(ev.vals[k], 400);
  });

  var carry = ev.carry !== false;   // blank means "leave as it was"
  var n = 0;
  ids.forEach(function (id) {
    var at = equipFindIdx_(h.d, id);
    if (at < 0) return;
    var it = h.d.equip[at];
    var prev = (it.insp && it.insp.length) ? it.insp[it.insp.length - 1] : {};
    var rec = { date: date, by: tech.name, byId: tech.id, ts: Date.now() };
    keys.forEach(function (k) {
      rec[k] = (carry && !vals[k]) ? (prev[k] || "") : vals[k];
    });
    it.insp = (it.insp || []).concat([rec]);
    if (it.insp.length > EQUIP_KEEP) it.insp = it.insp.slice(-EQUIP_KEEP);
    n++;
  });
  if (!n) return { error: "Those items are no longer on the register. Refresh the app." };
  techSave_(h);
  return { ok: true, n: n };
}

/* what a technician sees for one site */
function equipForSite_(d, site) {
  return d.equip.filter(function (e) { return e.site === site; })
    .map(function (e) {
      var last = (e.insp && e.insp.length) ? e.insp[e.insp.length - 1] : null;
      var copy = {};
      Object.keys(e).forEach(function (k) { if (k !== "insp") copy[k] = e[k]; });
      copy.last = last;
      copy.n = (e.insp || []).length;
      return copy;
    });
}

/* every site that has anything on its register */
function equipSites_(d) {
  var s = {};
  d.equip.forEach(function (e) { if (e.site) s[e.site] = (s[e.site] || 0) + 1; });
  return Object.keys(s).sort().map(function (k) { return { site: k, n: s[k] }; });
}

/* ---------- material requirement list after service (with photos) ---------- */
function mrlSum_(f) {
  return { id: f.id, site: f.site, date: f.date, status: f.status, tech: f.tech, ts: f.mod, n: (f.items || []).length };
}
function mrlSave_(tech, h, form, isAdmin) {
  form = form || {};
  var id = cleanStr_(form.id, 40);
  if (!/^[A-Za-z0-9_-]{4,40}$/.test(id)) return { error: "Bad list id." };
  var site = cleanStr_(form.site, 120).trim();
  if (!site) return { error: "Choose the site." };
  var date = cleanStr_(form.date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > dayStr_(1)) return { error: "Check the service date." };
  var status = form.status === "final" ? "final" : "draft";
  var hdr = {};
  ["client", "loc", "rep", "amc", "svcno", "sys", "tech", "sup", "sub"].forEach(function (k) { hdr[k] = cleanStr_((form.hdr || {})[k], 120); });
  var items = (form.items || []).slice(0, 60).map(function (it) {
    var ph = (it.ph || []).filter(function (x) { return /^[A-Za-z0-9_-]{10,60}$/.test(String(x)); }).slice(0, 4);
    return { d: cleanStr_(it.d, 300), m: cleanStr_(it.m, 160), u: cleanStr_(it.u, 12), q: cleanStr_(it.q, 12), r: cleanStr_(it.r, 300), ph: ph };
  }).filter(function (it) { return it.d.trim(); });
  if (status === "final") {
    if (!items.length) return { error: "Add at least one item." };
    var noQ = items.filter(function (it) { return !it.q.trim() || !it.u.trim(); }).length;
    if (noQ) return { error: noQ + " item(s) have no quantity or unit." };
  }
  var cur = null, idx = -1;
  h.d.mrls.forEach(function (f, i) { if (f.id === id) { cur = f; idx = i; } });
  if (cur) {
    if (!isAdmin && cur.techId !== tech.id) return { error: "This list belongs to another technician." };
    if (!isAdmin && cur.status === "final") return { error: "Already submitted. Ask your supervisor to reopen it." };
  }
  var rec = { id: id, techId: cur ? cur.techId : tech.id, tech: cur ? cur.tech : tech.name, site: site, date: date, status: status,
              hdr: hdr, items: items, mod: Date.now() };
  if (idx > -1) h.d.mrls[idx] = rec; else h.d.mrls.push(rec);
  techSave_(h);
  return { ok: true, form: rec };
}
function photoFolder_() {
  var it = DriveApp.getFoldersByName("GSSC Tech Photos");
  return it.hasNext() ? it.next() : DriveApp.createFolder("GSSC Tech Photos");
}
function tplItems_(t) {
  var n = 0; (t.sections || []).forEach(function (sc) { n += (sc.items || []).length; }); return n;
}
function cleanStr_(v, n) { return String(v == null ? "" : v).slice(0, n); }
function chkSave_(tech, h, form, isAdmin) {
  form = form || {};
  var id = cleanStr_(form.id, 40);
  if (!/^[A-Za-z0-9_-]{4,40}$/.test(id)) return { error: "Bad checklist id." };
  var tpl = null;
  h.d.tpls.forEach(function (t) { if (t.id === form.tplId) tpl = t; });
  if (!tpl) return { error: "That checklist is no longer available. Refresh the app." };
  var site = cleanStr_(form.site, 120).trim();
  if (!site) return { error: "Choose the site." };
  var date = cleanStr_(form.date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > dayStr_(1)) return { error: "Check the inspection date." };
  var status = form.status === "final" ? "final" : "draft";
  var hdr = {};
  Object.keys(form.hdr || {}).slice(0, 20).forEach(function (k) { hdr[cleanStr_(k, 24)] = cleanStr_(form.hdr[k], 120); });
  var ans = {}, done = 0, total = tplItems_(tpl);
  (tpl.sections || []).forEach(function (sc, si) {
    (sc.items || []).forEach(function (it, ii) {
      var k = si + "_" + ii, a = (form.ans || {})[k];
      if (a && (a.v === "y" || a.v === "n" || a.v === "na" || a.c)) {
        var v = (a.v === "y" || a.v === "n" || a.v === "na") ? a.v : "";
        ans[k] = { v: v, c: cleanStr_(a.c, 600) };
        if (v) done++;
      }
    });
  });
  if (status === "final" && done < total) {
    return { error: "Answer every item (Yes, No or N/A) before submitting. " + (total - done) + " left." };
  }
  var finds = (form.finds || []).slice(0, 30).map(function (r) {
    return { f: cleanStr_(r.f, 300), l: cleanStr_(r.l, 120), p: cleanStr_(r.p, 12), a: cleanStr_(r.a, 300) };
  }).filter(function (r) { return r.f || r.l || r.a; });
  var sign = { tech: cleanStr_((form.sign || {}).tech, 80), client: cleanStr_((form.sign || {}).client, 80) };
  var cur = null, idx = -1;
  h.d.forms.forEach(function (f, i) { if (f.id === id) { cur = f; idx = i; } });
  if (cur) {
    if (!isAdmin && cur.techId !== tech.id) return { error: "This checklist belongs to another technician." };
    if (!isAdmin && cur.status === "final") return { error: "This checklist is already submitted. Ask your supervisor to reopen it." };
  }
  var rec = { id: id, techId: cur ? cur.techId : tech.id, tech: cur ? cur.tech : tech.name, tplId: tpl.id, tplName: tpl.name,
              site: site, date: date, svc: cleanStr_(form.svc, 20), status: status, hdr: hdr, ans: ans, finds: finds, sign: sign,
              done: done, total: total, mod: Date.now(), created: cur ? cur.created : Date.now() };
  if (idx > -1) h.d.forms[idx] = rec; else h.d.forms.push(rec);
  // what a technician writes about the system (panel make, pump model) is kept for the site and prefills next time
  (tpl.hdr || []).forEach(function (hf) {
    if (hf.rem && hdr[hf.k]) {
      if (!h.d.sites[site]) h.d.sites[site] = {};
      h.d.sites[site][hf.k] = hdr[hf.k];
    }
  });
  techSave_(h);
  return { ok: true, form: rec };
}
function tplClean_(t) {
  if (!t || typeof t !== "object") return null;
  var id = /^[A-Za-z0-9_-]{3,40}$/.test(t.id || "") ? t.id : "c" + newId_();
  var secs = [];
  (t.sections || []).slice(0, 40).forEach(function (sc) {
    var items = [];
    (sc.items || []).slice(0, 120).forEach(function (it) {
      var tx = cleanStr_(it.t, 600).trim();
      if (tx) items.push({ n: cleanStr_(it.n, 8), t: tx, ref: cleanStr_(it.ref, 60) });
    });
    if (items.length) secs.push({ t: cleanStr_(sc.t, 200), items: items });
  });
  if (!secs.length) return null;
  var hdr = (t.hdr || []).slice(0, 14).map(function (x) {
    var k = /^[a-z0-9_]{1,24}$/.test(x.k || "") ? x.k : "x_" + newId_();
    var ty = (x.t === "date" || x.t === "svc" || x.t === "auto") ? x.t : "text";
    return { k: k, l: cleanStr_(x.l, 40), t: ty, rem: !!x.rem };
  });
  var sites = (t.sites || []).slice(0, 80).map(function (x) { return cleanStr_(x, 120); }).filter(function (x) { return x; });
  return { id: id, name: cleanStr_(t.name || t.title, 80), short: cleanStr_(t.short || t.name, 16), title: cleanStr_(t.title || t.name, 120),
           sub: (t.sub || []).slice(0, 4).map(function (x) { return cleanStr_(x, 160); }), refCol: cleanStr_(t.refCol || "REFERENCE", 30),
           hdr: hdr, sections: secs, foot: cleanStr_(t.foot, 500), sites: sites, std: !!t.std };
}

function siteNames_(main) {
  var seen = {}, out = [];
  (main.contracts || []).forEach(function (c) {
    var n = String(c.site || "").trim();
    if (n && !seen[n]) { seen[n] = 1; out.push(n); }
  });
  return out.sort().slice(0, 150);
}

function techAct_(body) {
  var h = techLoad_(), main = mainData_();
  var act = body.action;
  if (act === "t_names") {
    return json_({ ok: true, names: (main.techs || []).filter(function (t) { return t.active !== false && h.d.pins[t.id]; })
      .map(function (t) { return t.name; }) });
  }
  var au = techAuth_(body, h, main);
  if (au.error) return json_({ ok: false, error: au.error });
  var tech = au.tech;
  if (act === "t_state") return json_(techState_(tech, h, main));
  if (act === "t_site_get") {
    var sr = h.d.sd[cleanStr_(body.site, 120)];
    return json_({ ok: true, rec: sr || null });
  }
  if (act === "t_site_save") {
    var sv = sdSave_(tech, h, body.ev || {});
    if (sv.error) return json_({ ok: false, error: sv.error });
    return json_(techState_(tech, h, main));
  }
  if (act === "t_mrl_get") {
    var mf = null;
    h.d.mrls.forEach(function (f) { if (f.id === body.id && f.techId === tech.id) mf = f; });
    return mf ? json_({ ok: true, form: mf }) : json_({ ok: false, error: "List not found." });
  }
  if (act === "t_mrl_save") {
    var mr = mrlSave_(tech, h, (body.ev || {}).form, false);
    if (mr.error) return json_({ ok: false, error: mr.error });
    return json_(techState_(tech, h, main));
  }
  if (act === "t_photo") {
    var pid = cleanStr_(body.pid, 40);
    if (!/^[A-Za-z0-9_-]{6,40}$/.test(pid)) return json_({ ok: false, error: "Bad photo id." });
    if (h.d.photos[pid]) return json_({ ok: true, fileId: h.d.photos[pid] });
    var b64 = String(body.data || "").replace(/^data:image\/jpeg;base64,/, "");
    if (!b64 || b64.length > 1800000 || !/^[A-Za-z0-9+\/=]+$/.test(b64)) return json_({ ok: false, error: "Photo too large or invalid." });
    var blob = Utilities.newBlob(Utilities.base64Decode(b64), "image/jpeg", dayStr_(0) + "_" + tech.name + "_" + pid + ".jpg");
    var pf = photoFolder_().createFile(blob);
    h.d.photos[pid] = pf.getId();
    techSave_(h);
    return json_({ ok: true, fileId: pf.getId() });
  }
  if (act === "t_equip_sites") {
    return json_({ ok: true, sites: equipSites_(h.d) });
  }
  if (act === "t_equip_get") {
    var esite = cleanStr_(body.site, 120).trim();
    if (!esite) return json_({ ok: false, error: "Choose the site." });
    return json_({ ok: true, site: esite, items: equipForSite_(h.d, esite),
      schema: h.d.equipSchema || [] });
  }
  if (act === "t_equip_save") {
    var er = equipInspect_(tech, h, body.ev || {});
    if (er.error) return json_({ ok: false, error: er.error });
    // the phone's send queue replaces its whole state with whatever comes back,
    // so this has to answer in the same shape as every other queued action
    var st = techState_(tech, h, main);
    st.equipSaved = er.n;
    return json_(st);
  }
  if (act === "t_chk_get") {
    var gf = null;
    h.d.forms.forEach(function (f) { if (f.id === body.id && f.techId === tech.id) gf = f; });
    return gf ? json_({ ok: true, form: gf }) : json_({ ok: false, error: "Checklist not found." });
  }
  if (act === "t_chk_save") {
    var cr = chkSave_(tech, h, (body.ev || {}).form, false);
    if (cr.error) return json_({ ok: false, error: cr.error });
    return json_(techState_(tech, h, main));
  }

  var ev = body.ev || {};
  var id = String(ev.id || "");
  if (!id) return json_({ ok: false, error: "no event id" });
  var dup = h.d.events.some(function (e) { return e.id === id; });
  if (dup) return json_(techState_(tech, h, main));

  var rec = { id: id, ts: Date.now(), clientTs: Number(ev.clientTs) || 0, techId: tech.id, tech: tech.name };
  if (act === "t_job") {
    if (ev.act !== "start" && ev.act !== "complete") return json_({ ok: false, error: "bad job action" });
    rec.kind = "job"; rec.act = ev.act;
    rec.dutyId = String(ev.dutyId || ""); rec.ref = String(ev.ref || ""); rec.site = String(ev.site || "").slice(0, 120);
    if (!rec.dutyId) return json_({ ok: false, error: "no job" });
    if (ev.act === "complete") {
      rec.jcc = String(ev.jcc || "").trim().slice(0, 40);
      if (!rec.jcc) return json_({ ok: false, error: "JCC number is compulsory to complete a job." });
      var duty = null;
      (main.duties || []).forEach(function (x) { if (x.id === rec.dutyId) duty = x; });
      var need = duty ? jobInfo_(main, duty).items : [];
      if (need.length && !(ev.items && ev.items.total === need.length && ev.items.done === need.length)) {
        return json_({ ok: false, error: "Tick every scope item. Nothing was marked completed." });
      }
      rec.sr = String(ev.sr || "").trim().slice(0, 40);
      rec.remarks = String(ev.remarks || "").slice(0, 500);
      if (ev.items) rec.items = { done: Number(ev.items.done) || 0, total: Number(ev.items.total) || 0 };
    }
  } else if (act === "t_row") {
    if (ev.rowKind !== "amc" && ev.rowKind !== "gmc") return json_({ ok: false, error: "bad list" });
    var row = null, rows = ev.rowKind === "amc" ? (main.amc || []) : (main.gmc || []);
    rows.forEach(function (x) { if (x.id === ev.rowId) row = x; });
    if (!row) return json_({ ok: false, error: "Job not found. Refresh and try again." });
    var cur = rowState_(h)[ev.rowKind + "|" + row.id];
    if (row.status === "Completed" || (cur && cur.st === "Completed")) return json_({ ok: false, error: "Already completed." });
    if (cur && cur.st === "Submitted") {
      return json_({ ok: false, error: "Already submitted by " + cur.sub.tech + ". Waiting for your supervisor to verify." });
    }
    var dd = String(ev.doneDate || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dd) || dd > dayStr_(0) || dd < dayStr_(-45)) {
      return json_({ ok: false, error: "Date must be within the last 45 days and not in the future." });
    }
    var result = ev.result === "partial" ? "partial" : "complete";
    var items = ev.rowKind === "gmc" ? scopeItems_(row.scope) : [];
    var jc = String(ev.jcc || "").trim().slice(0, 40);
    var remaining = String(ev.remaining || "").trim().slice(0, 600);
    if (result === "complete") {
      if (ev.rowKind === "gmc" && !jc) return json_({ ok: false, error: "JCC number is compulsory to complete a GMC job." });
      if (ev.rowKind === "amc" && !String(ev.sr || "").trim()) return json_({ ok: false, error: "Service report (SR) number is compulsory to complete an AMC service." });
      if (items.length && !(ev.items && ev.items.total === items.length && ev.items.done === items.length)) {
        return json_({ ok: false, error: "Tick every scope item. Nothing was marked completed." });
      }
    } else if (!remaining) {
      return json_({ ok: false, error: "Write what is remaining." });
    }
    rec.kind = "row"; rec.act = "submit"; rec.result = result; rec.rowKind = ev.rowKind; rec.rowId = row.id;
    rec.site = ev.rowKind === "amc" ? (row.site || "") : (row.client || row.clientRaw || "");
    rec.no = ev.rowKind === "amc" ? (row.amcNo || "") : (row.gmcNo || "");
    rec.doneDate = dd; rec.jcc = jc; rec.sr = String(ev.sr || "").trim().slice(0, 40);
    rec.note = String(ev.remarks || "").slice(0, 600);
    rec.remaining = result === "partial" ? remaining : "";
    if (items.length) {
      var dn = result === "complete" ? items.length : Math.max(0, Math.min(items.length, Number(ev.items && ev.items.done) || 0));
      rec.items = { done: dn, total: items.length };
    }
  } else if (act === "t_tool") {
    if (ev.act !== "out" && ev.act !== "return") return json_({ ok: false, error: "bad tool action" });
    var tools = toolState_(h.d), t = null;
    tools.forEach(function (x) { if (x.id === ev.toolId) t = x; });
    if (!t) return json_({ ok: false, error: "Unknown tool." });
    if (ev.act === "out") {
      if (t.holder && t.holderId !== tech.id) return json_({ ok: false, error: t.name + " is with " + t.holder + " now." });
      if (t.holderId === tech.id) return json_(techState_(tech, h, main));
    } else {
      if (!t.holder) return json_(techState_(tech, h, main));
      if (t.holderId !== tech.id) return json_({ ok: false, error: t.name + " is with " + t.holder + ". Only they or your supervisor can return it." });
    }
    rec.kind = "tool"; rec.act = ev.act; rec.toolId = t.id; rec.tool = t.name;
    rec.site = String(ev.site || "").slice(0, 120);
    rec.cond = ev.act === "return" ? (ev.cond === "Damaged" ? "Damaged" : "OK") : "";
    rec.note = String(ev.note || "").slice(0, 300);
  } else {
    return json_({ ok: false, error: "unknown action" });
  }
  h.d.events.push(rec);
  techSave_(h);
  return json_(techState_(tech, h, main));
}

/* admin side — needs the secret KEY, same as the rest of the app */
/* Run this once from the editor (Run button) to give the script permission to read your Google Calendar */
function authCal() { return CalendarApp.getDefaultCalendar().getName(); }

/* events from the owner's own Google Calendar, so the app can show what was added there */
function gcalEvents_(body) {
  var f = String(body.from || ""), t = String(body.to || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t)) return json_({ ok: false, error: "bad dates" });
  var a = f.split("-"), b = t.split("-");
  var from = new Date(+a[0], +a[1] - 1, +a[2]), to = new Date(+b[0], +b[1] - 1, +b[2] + 1);
  var out = [];
  CalendarApp.getDefaultCalendar().getEvents(from, to).forEach(function (e) {
    var allDay = e.isAllDayEvent();
    var s = e.getStartTime(), en = e.getEndTime();
    var last = allDay ? new Date(en.getTime() - 1) : s;
    var d0 = Utilities.formatDate(s, "Asia/Riyadh", "yyyy-MM-dd");
    var d1 = Utilities.formatDate(last, "Asia/Riyadh", "yyyy-MM-dd");
    var days = [d0];
    if (d1 > d0) {
      var c = new Date(s.getTime());
      for (var i = 0; i < 14; i++) {
        c = new Date(c.getTime() + 864e5);
        var ds = Utilities.formatDate(c, "Asia/Riyadh", "yyyy-MM-dd");
        if (ds > d1) break;
        days.push(ds);
      }
    }
    var tm = allDay ? "" : Utilities.formatDate(s, "Asia/Riyadh", "HH:mm");
    days.forEach(function (d) {
      out.push({ id: e.getId() + d, date: d, time: tm, title: e.getTitle(), loc: e.getLocation() || "", desc: String(e.getDescription() || "").slice(0, 200) });
    });
  });
  return json_({ ok: true, events: out });
}

function adminAct_(body) {
  if (body.action === "a_gcal") return gcalEvents_(body);
  var h = techLoad_(), main = mainData_(), act = body.action;
  if (act === "a_events") {
    var cut = Date.now() - 45 * 864e5;
    var evs = h.d.events.filter(function (e) { return e.ts >= cut; });
    return json_({ ok: true, version: SCRIPT_VERSION, now: Date.now(), events: evs, tools: toolState_(h.d),
      pins: (main.techs || []).map(function (t) { return { id: t.id, name: t.name, active: t.active !== false, pinSet: !!h.d.pins[t.id] }; }) });
  }
  if (act === "a_sd_save") {
    var sdSite = cleanStr_(body.site, 120).trim();
    if (!sdSite) return json_({ ok: false, error: "Choose the site." });
    var sdData = {}, sdN = 0, sdKeys = Object.keys(body.data || {});
    if (sdKeys.length > 900) return json_({ ok: false, error: "Too much data." });
    sdKeys.forEach(function (k) {
      if (!/^[a-z0-9]{2,30}$/.test(k)) return;
      var v = cleanStr_(body.data[k], 200);
      if (v !== "") { sdData[k] = v; sdN++; }
    });
    var sdPrev = h.d.sd[sdSite];
    h.d.sd[sdSite] = { data: sdData, by: "Supervisor", byId: "admin", mod: Date.now(), n: sdN, first: sdPrev ? sdPrev.first : "Supervisor" };
    techSave_(h);
    return json_({ ok: true });
  }
  if (act === "a_sd_list") {
    var sl = h.d.sd, out = Object.keys(sl).map(function (k) { return { site: k, by: sl[k].by, mod: sl[k].mod, n: sl[k].n || 0 }; });
    return json_({ ok: true, list: out });
  }
  if (act === "a_sd_get") {
    var sg = h.d.sd[cleanStr_(body.site, 120)];
    return sg ? json_({ ok: true, rec: sg }) : json_({ ok: false, error: "No data for this site." });
  }
  if (act === "a_sd_del") {
    delete h.d.sd[cleanStr_(body.site, 120)];
    techSave_(h);
    return json_({ ok: true });
  }
  if (act === "a_mrls") {
    return json_({ ok: true, list: h.d.mrls.slice(-300).reverse().map(mrlSum_) });
  }
  if (act === "a_mrl_get") {
    var am = null;
    h.d.mrls.forEach(function (f) { if (f.id === body.id) am = f; });
    return am ? json_({ ok: true, form: am }) : json_({ ok: false, error: "List not found." });
  }
  if (act === "a_mrl_reopen") {
    var rm = null;
    h.d.mrls.forEach(function (f) { if (f.id === body.id) rm = f; });
    if (!rm) return json_({ ok: false, error: "List not found." });
    rm.status = "draft"; rm.mod = Date.now();
    techSave_(h);
    return json_({ ok: true });
  }
  if (act === "a_mrl_del") {
    h.d.mrls = h.d.mrls.filter(function (f) { return f.id !== body.id; });
    techSave_(h);
    return json_({ ok: true });
  }
  if (act === "a_photo") {
    var fid = String(body.id || "");
    if (!/^[A-Za-z0-9_-]{10,60}$/.test(fid)) return json_({ ok: false, error: "Bad photo id." });
    var known = false;
    Object.keys(h.d.photos).forEach(function (k) { if (h.d.photos[k] === fid) known = true; });
    if (!known) return json_({ ok: false, error: "Unknown photo." });
    try {
      var bl = DriveApp.getFileById(fid).getBlob();
      return json_({ ok: true, data: "data:image/jpeg;base64," + Utilities.base64Encode(bl.getBytes()) });
    } catch (err) { return json_({ ok: false, error: "Photo not found in Drive." }); }
  }
  if (act === "a_tpls") {
    return json_({ ok: true, tpls: h.d.tpls });
  }
  if (act === "a_tpl_save") {
    var tc = tplClean_(body.tpl);
    if (!tc) return json_({ ok: false, error: "The checklist has no items." });
    var ti = -1;
    h.d.tpls.forEach(function (x, i) { if (x.id === tc.id) ti = i; });
    if (ti > -1) h.d.tpls[ti] = tc; else h.d.tpls.push(tc);
    if (h.d.tpls.length > 60) return json_({ ok: false, error: "Too many checklists (60 maximum)." });
    techSave_(h);
    return json_({ ok: true, tpls: h.d.tpls });
  }
  if (act === "a_tpl_del") {
    h.d.tpls = h.d.tpls.filter(function (x) { return x.id !== body.id; });
    techSave_(h);
    return json_({ ok: true, tpls: h.d.tpls });
  }
  if (act === "a_forms") {
    return json_({ ok: true, forms: h.d.forms.slice(-400).reverse().map(formSum_), tpls: h.d.tpls, sites: h.d.sites });
  }
  if (act === "a_form_get") {
    var af = null;
    h.d.forms.forEach(function (f) { if (f.id === body.id) af = f; });
    return af ? json_({ ok: true, form: af }) : json_({ ok: false, error: "Checklist not found." });
  }
  if (act === "a_form_reopen") {
    var rf = null;
    h.d.forms.forEach(function (f) { if (f.id === body.id) rf = f; });
    if (!rf) return json_({ ok: false, error: "Checklist not found." });
    rf.status = "draft"; rf.mod = Date.now();
    techSave_(h);
    return json_({ ok: true });
  }
  if (act === "a_form_del") {
    h.d.forms = h.d.forms.filter(function (f) { return f.id !== body.id; });
    techSave_(h);
    return json_({ ok: true });
  }
  if (act === "a_equip_push") {
    var esc2 = equipSchemaSave_(h, body.schema);
    var ep = equipPush_(h, body.items || [], cleanStr_(body.site, 120).trim());
    if (ep.error) return json_({ ok: false, error: ep.error });
    ep.schema = esc2;
    return json_(ep);
  }
  if (act === "a_equip_pull") {
    return json_({ ok: true, equip: h.d.equip, version: SCRIPT_VERSION });
  }
  if (act === "a_setpin") {
    var pin = String(body.pin || "");
    if (!/^[0-9]{4,8}$/.test(pin)) return json_({ ok: false, error: "PIN must be 4 to 8 digits." });
    var known = (main.techs || []).some(function (t) { return t.id === body.techId; });
    if (!known) return json_({ ok: false, error: "Technician not found." });
    var salt = newId_() + newId_();
    h.d.pins[body.techId] = { salt: salt, hash: hashPin_(salt, pin) };
    CacheService.getScriptCache().remove("tf_" + body.techId);
    techSave_(h);
    return json_({ ok: true });
  }
  if (act === "a_clearpin") {
    delete h.d.pins[body.techId];
    techSave_(h);
    return json_({ ok: true });
  }
  if (act === "a_tools") {
    var names = (body.names || []).map(function (x) { return String(x).trim(); }).filter(function (x) { return x; });
    if (!names.length) return json_({ ok: false, error: "Keep at least one tool." });
    var state = toolState_(h.d), heldNames = {};
    state.forEach(function (t) { if (t.holder) heldNames[t.name.toLowerCase()] = t.holder; });
    var keep = {};
    var next = names.map(function (n) {
      var ex = null;
      h.d.tools.forEach(function (t) { if (t.name.toLowerCase() === n.toLowerCase()) ex = t; });
      if (ex) { keep[ex.id] = 1; return { id: ex.id, name: n }; }
      return { id: newId_(), name: n };
    });
    var blocked = h.d.tools.filter(function (t) { return !keep[t.id] && heldNames[t.name.toLowerCase()]; });
    if (blocked.length) return json_({ ok: false, error: blocked[0].name + " is still with " + heldNames[blocked[0].name.toLowerCase()] + ". Return it first." });
    h.d.tools = next;
    techSave_(h);
    return json_({ ok: true });
  }
  if (act === "a_verify") {
    var vk = body.rowKind + "|" + body.rowId, vs = rowState_(h)[vk];
    if (!vs || vs.st !== "Submitted") return json_({ ok: false, error: "Nothing waiting to verify for this job." });
    h.d.events.push({ id: "v" + newId_(), ts: Date.now(), clientTs: 0, techId: "admin", tech: "Supervisor", kind: "verify",
      ok: !!body.ok, comment: String(body.comment || "").slice(0, 300), rowKind: body.rowKind, rowId: body.rowId,
      site: vs.sub.site, no: vs.sub.no });
    techSave_(h);
    return json_({ ok: true });
  }
  if (act === "a_return") {
    var tl = toolState_(h.d), tt = null;
    tl.forEach(function (x) { if (x.id === body.toolId) tt = x; });
    if (!tt) return json_({ ok: false, error: "Unknown tool." });
    if (tt.holder) {
      h.d.events.push({ id: "adm" + newId_(), ts: Date.now(), clientTs: 0, techId: "admin", tech: "Supervisor", kind: "tool",
        act: "return", toolId: tt.id, tool: tt.name, site: "", cond: "OK", note: "Returned by supervisor (was with " + tt.holder + ")" });
      techSave_(h);
    }
    return json_({ ok: true });
  }
  if (act === "a_give") {
    /* supervisor hands a tool to a technician; body.add puts a new tool on the list first */
    var gTech = null, gTool = null, gName = cleanStr_(body.tool, 80).trim(), gAdded = false;
    (main.techs || []).forEach(function (x) { if (x.id === body.techId && x.active !== false) gTech = x; });
    if (!gTech) return json_({ ok: false, error: "Technician not found." });
    toolState_(h.d).forEach(function (x) {
      if (body.toolId ? x.id === body.toolId : x.name.toLowerCase() === gName.toLowerCase()) gTool = x;
    });
    if (!gTool) {
      if (body.toolId || !gName || !body.add) return json_({ ok: false, error: "Unknown tool." });
      gTool = { id: newId_(), name: gName, holder: "", holderId: "" };
      h.d.tools.push({ id: gTool.id, name: gTool.name });
      gAdded = true;
    }
    if (gTool.holder && gTool.holderId !== gTech.id) return json_({ ok: false, error: gTool.name + " is still with " + gTool.holder + ". Return it first." });
    if (!gTool.holder) {
      h.d.events.push({ id: "adm" + newId_(), ts: Date.now(), clientTs: 0, techId: gTech.id, tech: gTech.name, kind: "tool",
        act: "out", toolId: gTool.id, tool: gTool.name, site: cleanStr_(body.site, 120).trim(), cond: "", note: "Given by supervisor" });
      techSave_(h);
    }
    return json_({ ok: true, added: gAdded, tool: toolState_(h.d).filter(function (x) { return x.id === gTool.id; })[0] });
  }
  return json_({ ok: false, error: "unknown action" });
}

/* the app writes the shared list back */
function doPost(e) {
  if (e && e.parameter && e.parameter.mcp !== undefined) {
    try { return mcpHttp_(e, "POST"); }
    catch (err) { return json_({ jsonrpc: "2.0", id: null, error: { code: -32603, message: String(err) } }); }
  }
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var body = {};
    try { body = JSON.parse(e.postData.contents); } catch (err) {}
    var act0 = String(body.action || "");
    if (act0.indexOf("t_") === 0) {
      return techAct_(body);
    }
    if (String(body.key || "") !== KEY) {
      return json_({ ok: false, error: "wrong key" });
    }
    if (act0.indexOf("a_") === 0) {
      return adminAct_(body);
    }
    if (body.action === "file") {
      return saveFile_(body);
    }
    if (body.action === "ping") {
      return json_({
        ok: true,
        version: SCRIPT_VERSION,
        claudeKeySet: !!CLAUDE_KEY,
        model: CLAUDE_MODEL,
        icsToken: icsToken_(),
        mcpToken: mcpToken_()
      });
    }
    if (body.action === "mcp_reset") {
      return json_({ ok: true, mcpToken: mcpTokenReset_() });
    }
    if (body.action === "ask") {
      return claudeAsk_(body);
    }
    if (body.action === "act") {
      return claudeAct_(body);
    }
    if (body.action === "read") {
      return claudeRead_(body);
    }
    if (body.action === "look") {
      return claudeLook_(body);
    }
    if (body.action === "mcp_patch") {
      return mcpPatch_(body);
    }
    if (!body.data) {
      return json_({ ok: false, error: "no data sent" });
    }
    var payload = { updatedAt: Date.now(), data: body.data };
    getFile_().setContent(JSON.stringify(payload));
    return json_({ ok: true, updatedAt: payload.updatedAt });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (err) {}
  }
}

/* ===============================================================
   CLAUDE CONNECTOR (MCP)
   Lets Claude (claude.ai on phone or laptop, Claude Desktop, Claude Code)
   read and update this tracker directly. No extra server is needed:
   this script IS the connector. Its address is this web app's /exec
   address plus ?mcp=<connector password>. The app shows the full address
   under Data & team > Claude connector. The password is made by the
   script itself and kept in Script Properties, never in this code.
   Claude is told to show every change and wait for a yes before saving.
   =============================================================== */
function mcpToken_() {
  var pr = PropertiesService.getScriptProperties();
  var t = pr.getProperty("MCP_TOKEN");
  if (!t) {
    t = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "").slice(0, 12);
    pr.setProperty("MCP_TOKEN", t);
  }
  return t;
}
function mcpTokenReset_() {
  PropertiesService.getScriptProperties().deleteProperty("MCP_TOKEN");
  return mcpToken_();
}

/* rows from Claude are merged one by one under the lock, so they never wipe out
   a change the app saved a moment ago */
var MCP_COLL = ["contracts", "amc", "gmc", "oncall", "duties", "techs", "files", "equip", "notes"];
function mcpMerge_(up, del) {
  var f = getFile_(), o;
  try { o = JSON.parse(f.getBlob().getDataAsString() || "{}"); } catch (err) { o = {}; }
  var d = o.data || {}, now = Date.now(), n = 0;
  d.tomb = d.tomb || {};
  up = up || {}; del = del || {};
  MCP_COLL.forEach(function (k) {
    if (!d[k]) d[k] = [];
    (up[k] || []).forEach(function (r) {
      if (!r || !r.id) return;
      r.mod = r.mod || now;
      var i = -1;
      d[k].forEach(function (x, j) { if (x.id === r.id) i = j; });
      if (i > -1) d[k][i] = r; else d[k].push(r);
      delete d.tomb[k + ":" + r.id];
      n++;
    });
    (del[k] || []).forEach(function (id) {
      d[k] = d[k].filter(function (x) { return x.id !== id; });
      d.tomb[k + ":" + id] = now;
      n++;
    });
  });
  d.updatedAt = now;
  f.setContent(JSON.stringify({ updatedAt: now, data: d }));
  return { ok: true, updatedAt: now, changed: n };
}
/* kept for the old Cloudflare Worker, in case one is still running */
function mcpPatch_(body) { return json_(mcpMerge_(body.upserts, body.deletes)); }

/* the web app entry point for Claude: doGet / doPost send ?mcp=... requests here */
function mcpHttp_(e, method) {
  var given = String((e && e.parameter && e.parameter.mcp) || "");
  if (!given || given !== mcpToken_()) {
    return json_({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Wrong connector address. Copy it again from the app: Data & team > Claude connector." } });
  }
  if (method === "GET") {
    return ContentService.createTextOutput("GSSC Tracker connector is running. Add this address in Claude: Settings > Connectors > Add custom connector.");
  }
  var body;
  try { body = JSON.parse((e.postData && e.postData.contents) || ""); }
  catch (err) { return json_({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
  var out;
  if (Array.isArray(body)) {
    out = body.map(function (m) { return MCP_.handle(m); }).filter(function (x) { return x; });
    if (!out.length) out = null;
  } else {
    out = MCP_.handle(body);
  }
  if (!out) return ContentService.createTextOutput("");   // notifications get no answer
  return json_(out);
}

var MCP_ = (function () {
const SERVER_INFO = { name: "gssc-tracker", version: "2.0.0" };
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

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

/* ------------------------------------------------------------- data access */

class Tracker {
  load() {
    let o;
    try { o = JSON.parse(getFile_().getBlob().getDataAsString() || "{}"); } catch (err) { o = {}; }
    const d = o.data || {};
    COLL.forEach((k) => { if (!Array.isArray(d[k])) d[k] = []; });
    d.tomb = d.tomb || {};
    d.updatedAt = d.updatedAt || o.updatedAt || 0;
    return d;
  }
  /** Save only the changed records, merged under the script lock. */
  save(upserts, deletes) {
    const now = Date.now();
    Object.keys(upserts || {}).forEach((k) => upserts[k].forEach((r) => { r.mod = now; }));
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try { return mcpMerge_(upserts || {}, deletes || {}); }
    finally { try { lock.releaseLock(); } catch (err) {} }
  }
  /** Tool holders and technician updates from the technician app's file. */
  events() {
    const out = adminAct_({ action: "a_events" });
    return JSON.parse(out.getContent());
  }
  /** Hand a tool to a technician, under the same lock the app uses. */
  giveTool(req) {
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try { return JSON.parse(adminAct_({ ...req, action: "a_give" }).getContent()); }
    finally { try { lock.releaseLock(); } catch (err) {} }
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
    run: (t, a) => {
      const d = t.load(), m = a.month || todayRiyadh().slice(0, 7), today = todayRiyadh();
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
    run: (t, a) => {
      const d = t.load();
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
    run: (t, a) => {
      const d = t.load();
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
    run: (t, a) => {
      const d = t.load(), r = findJob(d, a.kind, a.ref);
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
    run: (t, a) => {
      const d = t.load(), cur = findJob(d, "amc", a.ref), r = { ...cur };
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
      t.save({ amc: [r] });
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
    run: (t, a) => {
      const d = t.load(), cur = findJob(d, "gmc", a.ref), r = { ...cur };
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
      t.save({ gmc: [r] });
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
    run: (t, a) => {
      const d = t.load(), no = gmcNorm(a.gmcNo);
      const dup = d.gmc.find((x) => String(x.gmcNo).toUpperCase() === no);
      if (dup) throw new UserError(`${no} already exists (id ${dup.id}, ${dup.client}, ${dup.status}). Use update_gmc instead.`);
      if (a.month && !isMonth(a.month)) throw new UserError("month must be YYYY-MM");
      const r = { id: uid(), month: a.month || todayRiyadh().slice(0, 7), gmcNo: no, clientRaw: a.site || a.client, client: a.client,
        desc: a.desc || "", scope: a.scope || "", jccNo: "", jccDate: "", doneBy: "", status: pickEnum(a.status || "Open", GMC_STATUS, "status"),
        report: "Not submitted", qtn: pickEnum(a.qtn || "To be sent", QTN, "qtn"), schedDate: pickDate(a.schedDate || "", "schedDate"), doneDate: "",
        techs: a.technicians ? resolveTechs(d, a.technicians) : [], remind: 1, remarks: a.remarks || "", progress: "",
        location: a.location ? pickEnum(a.location, LOCATIONS, "location") : "", items: [] };
      if (r.status === "Completed") throw new UserError("A new job cannot start as Completed: add it, then update with the JCC no.");
      t.save({ gmc: [r] });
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
    run: (t, a) => {
      const d = t.load();
      if (a.month && !isMonth(a.month)) throw new UserError("month must be YYYY-MM");
      const r = { id: uid(), month: a.month || todayRiyadh().slice(0, 7), contractId: "", amcNo: String(a.amcNo), site: a.site, system: a.system || "",
        serviceNo: a.serviceNo || "1st Serv", client: a.client || a.site, location: a.location ? pickEnum(a.location, LOCATIONS, "location") : "",
        freq: "Quarterly", contractStatus: "Active", status: "Open", schedDate: pickDate(a.schedDate || "", "schedDate"), doneDate: "",
        report: "Not submitted", qtn: "Not required", techs: a.technicians ? resolveTechs(d, a.technicians) : [], srNo: "", jccNo: "",
        doneBy: "", techText: "", remind: 1, notes: a.notes || "", progress: "" };
      const c = d.contracts.find((x) => String(x.amcNo) === r.amcNo);
      if (c) r.contractId = c.id;
      t.save({ amc: [r] });
      return { saved: true, row: amcOut(d, r, true) };
    },
  },
  {
    name: "list_duties",
    description: "Duty schedule: who is assigned where, between two dates (default today and tomorrow).",
    inputSchema: S({ from: str("YYYY-MM-DD"), to: str("YYYY-MM-DD"), technician: str("name") }),
    annotations: { readOnlyHint: true },
    run: (t, a) => {
      const d = t.load(), from = a.from || todayRiyadh();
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
    run: (t, a) => {
      const d = t.load();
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
      t.save(up);
      return { saved: true, duty: { ...rec, technicians: names(d, ids) },
        warning: clash.length ? "Already on another duty that day: " + clash.map((x) => names(d, x.techIds.filter((i) => ids.includes(i))).join(", ") + " at " + x.siteText).join("; ") : undefined };
    },
  },
  {
    name: "remove_duty",
    description: "Delete one duty row by id (from list_duties). Confirm with the user before calling.",
    inputSchema: S({ id: str("duty id") }, ["id"]),
    annotations: { destructiveHint: true },
    run: (t, a) => {
      const d = t.load(), x = d.duties.find((y) => y.id === a.id);
      if (!x) throw new UserError("No duty with that id.");
      t.save({}, { duties: [a.id] });
      return { removed: true, duty: { date: x.date, site: x.siteText, technicians: names(d, x.techIds) } };
    },
  },
  {
    name: "list_technicians",
    description: "Technician roster with ids, trade and active flag.",
    inputSchema: S({ includeInactive: { type: "boolean" } }),
    annotations: { readOnlyHint: true },
    run: (t, a) => {
      const d = t.load();
      return d.techs.filter((x) => a.includeInactive || x.active !== false).map((x) => ({ id: x.id, name: x.name, trade: x.trade || "", active: x.active !== false }));
    },
  },
  {
    name: "list_oncall",
    description: "On-call / breakdown calls. Closed calls hidden unless includeClosed.",
    inputSchema: S({ month: str("YYYY-MM"), includeClosed: { type: "boolean" }, search: str("free text") }),
    annotations: { readOnlyHint: true },
    run: (t, a) => {
      const d = t.load();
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
    run: (t, a) => {
      const d = t.load();
      if (a.text) {
        const n = { id: uid(), text: a.text, kind: a.kind || "note", done: false, created: todayRiyadh() };
        t.save({ notes: [n] });
        return { added: n };
      }
      if (a.doneId) {
        const n = d.notes.find((x) => x.id === a.doneId);
        if (!n) throw new UserError("No note with that id.");
        t.save({ notes: [{ ...n, done: true }] });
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
    run: (t, a) => {
      const r = t.events();
      if (!r || !r.ok) throw new UserError("Could not read technician data: " + ((r && r.error) || "no answer"));
      const cut = Date.now() - (a.days || 7) * 864e5;
      return { tools: r.tools, scriptVersion: r.version,
        recentUpdates: (r.events || []).filter((e) => e.ts >= cut).sort((x, y) => y.ts - x.ts).slice(0, 80)
          .map((e) => { const o = { ...e, when: new Date(e.ts).toISOString() }; delete o.ts; delete o.clientTs; return o; }) };
    },
  },
  {
    name: "give_tool",
    description: "Record that a technician now holds a main tool. Set addIfMissing to also put a new tool on the tool list. Refused while someone else holds it. Confirm with the user before calling.",
    inputSchema: S({ tool: str("tool name"), technician: str("technician name"), site: str("site, optional"),
      addIfMissing: { type: "boolean", description: "add the tool to the list when it is not there yet" } }, ["tool", "technician"]),
    run: (t, a) => {
      const techId = resolveTechs(t.load(), [a.technician])[0];
      const r = t.giveTool({ tool: a.tool, techId, site: a.site || "", add: !!a.addIfMissing });
      if (!r.ok) throw new UserError(r.error === "Unknown tool." ? "No tool with that name. Set addIfMissing to add it." : r.error);
      return { saved: true, addedToList: r.added, tool: r.tool };
    },
  },
];

/* ---------------------------------------------------------------- MCP core */

const rpcOk = (id, result) => ({ jsonrpc: "2.0", id, result });
const rpcErr = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

function handle(msg) {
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
    case "ping": return isNote ? null : rpcOk(msg.id, {});
    case "tools/list":
      return rpcOk(msg.id, { tools: TOOLS.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, ...(annotations ? { annotations } : {}) })) });
    case "tools/call": {
      const tool = TOOLS.find((x) => x.name === p.name);
      if (!tool) return rpcErr(msg.id, -32602, "Unknown tool: " + p.name);
      try {
        const out = tool.run(new Tracker(), p.arguments || {});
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

return { handle, TOOLS };
})();
