// A tiny stand-in for Google Apps Script, so the REAL gssc-sync.gs can run in Node,
// served over HTTP the way script.google.com serves a web app: every GET or POST to
// /exec is answered with a 302 redirect to a one-time result address, which the
// client then fetches with GET (this is what Google really does).
import http from "node:http";
import vm from "node:vm";
import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const KEY = "test-sync-key-0123456789";

export function googleSandbox() {
  const files = new Map();
  let fid = 0;
  const mkFile = (name, content) => {
    const f = { id: "f" + ++fid, name, content: String(content), trashed: false,
      getBlob: () => ({ getDataAsString: () => f.content }), setContent: (c) => { f.content = String(c); return f; },
      isTrashed: () => f.trashed, getId: () => f.id, getUrl: () => "https://drive.example/" + f.id };
    files.set(name, f); return f;
  };
  const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
  let locked = false;
  const out = (s) => { const o = { content: String(s), mime: "text", setMimeType(m) { o.mime = m; return o; }, getContent: () => o.content }; return o; };
  const props = {};
  const ctx = {
    DriveApp: {
      getFilesByName: (n) => iter(files.has(n) ? [files.get(n)] : []),
      createFile: (n, c) => mkFile(n, c),
      getFoldersByName: () => iter([]),
      createFolder: () => ({ createFile: () => mkFile("upload", "") }),
    },
    MimeType: { PLAIN_TEXT: "text/plain" },
    ContentService: { createTextOutput: out, MimeType: { JSON: "json", ICAL: "ical", TEXT: "text" } },
    LockService: { getScriptLock: () => ({
      waitLock: () => { if (locked) throw new Error("lock held"); locked = true; },
      releaseLock: () => { locked = false; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: (k) => { delete props[k]; } }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      formatDate: (d) => new Date(d.getTime() + 3 * 3600e3).toISOString().slice(0, 10),
      base64Decode: (s) => [...Buffer.from(s, "base64")],
      newBlob: (b, m, n) => ({ b, m, n }),
      computeDigest: (alg, s) => [...crypto.createHash("sha256").update(s).digest()].map((x) => (x > 127 ? x - 256 : x)),
      DigestAlgorithm: { SHA_256: "sha256" },
    },
    UrlFetchApp: { fetch: () => { throw new Error("no network in test"); } },
    CalendarApp: {},
  };
  vm.createContext(ctx);
  const src = fs.readFileSync(ROOT + "gssc-sync.gs", "utf8").replace(/^var KEY = ".*";$/m, `var KEY = "${KEY}";`);
  vm.runInContext(src, ctx, { filename: "gssc-sync.gs" });
  return { ctx, files, props };
}

const MIME = { json: "application/json; charset=utf-8", text: "text/plain; charset=utf-8", ical: "text/calendar" };

export async function serveScript(g, log = []) {
  // Like Google: /exec answers 302 to a DIFFERENT origin (script.googleusercontent.com there,
  // a second port here) where the result is fetched once with GET.
  const results = new Map(); let n = 0;
  const echo = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    log.push(req.method + " " + u.pathname);
    if (req.method !== "GET" || u.pathname !== "/echo") { res.writeHead(405); return res.end(); }
    const r = results.get(u.searchParams.get("id")); results.delete(u.searchParams.get("id"));
    if (!r) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": MIME[r.mime] || MIME.text }); res.end(r.content);
  });
  await new Promise((ok) => echo.listen(0, "127.0.0.1", ok));
  const echoBase = `http://127.0.0.1:${echo.address().port}`;
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    log.push(req.method + " " + u.pathname);
    const m = u.pathname.match(/^\/macros\/s\/([\w-]+)\/exec$/);
    if (!m) { res.writeHead(404); return res.end(); }
    let raw = ""; for await (const c of req) raw += c;
    const parameter = Object.fromEntries(u.searchParams);
    const e = req.method === "POST" ? { parameter, postData: { contents: raw } } : { parameter };
    const r = req.method === "POST" ? g.ctx.doPost(e) : g.ctx.doGet(e);
    const id = String(++n); results.set(id, r);
    res.writeHead(302, { Location: `${echoBase}/echo?id=${id}` }); res.end();
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { server, echo, origin, scriptId: "AKfycbTEST_script_id_0123456789", get url() { return `${origin}/macros/s/${this.scriptId}/exec`; },
    close() { server.close(); echo.close(); } };
}

/* the app's own merge function, taken from index.html */
export function appMerge() {
  const html = fs.readFileSync(ROOT + "index.html", "utf8");
  const coll = html.match(/var COLL=\[[^\]]*\];/)[0];
  const start = html.indexOf("function mergeRemote(rem){");
  const end = html.indexOf("function syncStatusText(", start);
  const ctx = { state: null }; vm.createContext(ctx);
  vm.runInContext(coll + html.slice(start, end), ctx);
  return ctx;
}
