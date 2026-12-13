# GSSC Tracker MCP server

This lets Claude read and update the AMC / GMC tracker for you. You can ask things like
"what AMC visits are still open this month?", "mark P80098 completed, JCC 5512" or
"put Prem and Ismail on Spark Logistics tomorrow". Claude works through the same
Google Apps Script sync that your phone and laptop use, so a change made by Claude shows
up in the app at the next sync, and a change made in the app is visible to Claude.

It is one file, `worker.js`, with no packages to install. It runs free on Cloudflare
Workers, which gives you a web address you can add to claude.ai.

## What Claude can do

| Tool | What it does |
|---|---|
| `tracker_summary` | Month overview: AMC/GMC counts by status, overdue jobs, today's duties |
| `list_amc`, `list_gmc`, `get_job` | Find and read AMC visits and GMC / OSF jobs |
| `update_amc`, `update_gmc` | Change status, dates, SR no, JCC no, report, QTN, technicians, notes |
| `add_amc`, `add_gmc` | Add a new AMC visit or log a new GMC job |
| `list_duties`, `assign_duty`, `remove_duty` | Duty schedule, and who is free |
| `list_technicians`, `list_oncall` | Roster and open on-call calls |
| `notes` | Read, add or tick off your notes |
| `tools_status` | Who holds the Smoke Test Kit (and other tools), recent technician updates |

The same rules as the app apply: an AMC cannot be marked Completed without an SR no or
report Submitted, and a GMC cannot be marked Completed without a JCC no. Claude is told
to show you each change and wait for your yes before saving it.

## Setup (about 10 minutes, once)

You need three things:

1. **SYNC_URL**: your Apps Script address ending in `/exec`. It is in the app under
   Sync / Link this device.
2. **SYNC_KEY**: the secret key from the same screen (the `KEY` line in `gssc-sync.gs`).
3. **MCP_TOKEN**: a new password only for this server, at least 20 letters and numbers.
   Make one up, or use https://www.random.org/strings/. Do not reuse SYNC_KEY.

### Step 1. Put the server on Cloudflare (free)

1. Sign up or log in at https://dash.cloudflare.com.
2. Go to **Workers & Pages**, press **Create**, choose **Create Worker** (Hello World),
   name it `gssc-tracker-mcp`, and press **Deploy**.
3. Press **Edit code**. Delete everything in `worker.js` there, paste the whole of
   [`worker.js`](worker.js) from this folder, and press **Deploy**.
4. Go back to the Worker, open **Settings → Variables and Secrets**, and add three
   entries, each of type **Secret**: `SYNC_URL`, `SYNC_KEY`, `MCP_TOKEN`. Save.
5. Your Worker address looks like `https://gssc-tracker-mcp.<your-name>.workers.dev`.
   Open it in a browser: it should say "GSSC Tracker MCP server is running".

Your connector address is:

```
https://gssc-tracker-mcp.<your-name>.workers.dev/mcp/<MCP_TOKEN>
```

Keep this address private. Anyone with it can read and change the tracker.

### Step 2. Add it to Claude

**claude.ai (web, phone app, desktop app):** Settings → Connectors → **Add custom
connector**. Name: `GSSC Tracker`. URL: the connector address above. Press Add. Then in a
chat, open the tools menu and make sure GSSC Tracker is switched on.

**Claude Code:**

```
claude mcp add --transport http gssc-tracker https://gssc-tracker-mcp.<your-name>.workers.dev/mcp/<MCP_TOKEN>
```

### Step 3 (recommended). Update the Apps Script

The new `gssc-sync.gs` (version `2026-12-14-mcp`) adds a safe merge for changes coming
from Claude, so a change from Claude and a change from your phone at the same moment
cannot overwrite each other. The server also works with the old script, but this is safer.

1. Open your Apps Script project. **Before pasting, copy your own `KEY` line and
   `CLAUDE_KEY` line somewhere safe.**
2. Replace the whole script with the new `gssc-sync.gs` from GitHub, then put your
   `KEY` and `CLAUDE_KEY` lines back exactly as they were. Save.
3. **Deploy → Manage deployments → pencil icon → Version: New version → Deploy.**
   The `/exec` address stays the same.

## Changing the password later

Change `MCP_TOKEN` in Cloudflare (Settings → Variables and Secrets), then remove and
re-add the connector in Claude with the new address. If you ever change the app's
secret key, change `SYNC_KEY` in Cloudflare too.

## Running it on your own computer instead

Needs Node 18 or newer.

```
cd mcp
SYNC_URL=... SYNC_KEY=... MCP_TOKEN=... npm start
```

Connect to `http://localhost:8787/mcp/<MCP_TOKEN>`. claude.ai cannot reach your laptop,
so this is only for Claude Code or Claude Desktop on the same machine.

## Tests

```
cd mcp
npm test
```
