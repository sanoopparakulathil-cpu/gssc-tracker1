# GSSC Tracker: Claude connector

This lets Claude read and update the AMC / GMC tracker for you. You can ask things like
"what AMC visits are still open this month?", "mark P80098 completed, JCC 5512" or
"put Prem and Ismail on Spark Logistics tomorrow". A change made by Claude shows up in the
app at the next sync, and a change made in the app is visible to Claude straight away.

## How it works

The connector is built into the app's own Google script (`gssc-sync.gs`). All the tracker
logic, the rules and the saving happen there, in your own Google account.

Claude cannot call a Google script directly. Google answers every request with a
redirect to another web address, and Claude's connectors refuse to follow that kind of
redirect for security reasons. So the app's Netlify copy carries one tiny relay file,
[`netlify/functions/mcp.mjs`](../netlify/functions/mcp.mjs), which only passes Claude's
messages to your script and back. It stores nothing and needs no passwords or settings.
Because it lives in the same GitHub repository as the app, it updates itself whenever the
app is updated.

```
Claude  ->  your-site.netlify.app/mcp/<script id>/<connector password>   (relay, no settings)
        ->  script.google.com/.../exec?mcp=<connector password>            (your script does the work)
```

The connector password is made by your script and kept in its Script Properties, never
in any file. The app shows you the full address.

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
| `give_tool` | Records that a technician holds a tool; can add a new tool to the list |

The same rules as the app apply: an AMC cannot be marked Completed without an SR no or
report Submitted, and a GMC cannot be marked Completed without a JCC no. Claude is told
to show you each change and wait for your yes before saving it.

## Setup (once, about 5 minutes, works from the phone)

### 1. Update the Google script

1. Open your Apps Script project. **Copy your own `KEY` line and `CLAUDE_KEY` line
   somewhere safe first.**
2. Replace the whole script with the new [`gssc-sync.gs`](../gssc-sync.gs)
   (version `2026-12-15-connector`), then put your `KEY` and `CLAUDE_KEY` lines back
   exactly as they were. Save.
3. **Deploy → Manage deployments → pencil icon → Version: New version → Deploy.**
   The `/exec` address stays the same. Who has access must stay **Anyone**.

### 2. Put the app on Netlify from GitHub

1. Open **app.netlify.com** and log in.
2. **Add new site → Import an existing project → GitHub**, choose `gssc-tracker1`.
3. Leave every setting as it is and press **Deploy**. You get an address like
   `https://gssc-tracker.netlify.app`.

If you already have a Netlify copy that was uploaded by hand, open it and use
**Site configuration → Build & deploy → Link repository** to link it to `gssc-tracker1`
instead. From then on every app update on GitHub reaches Netlify by itself.

### 3. Add the connector to Claude

1. In the tracker app open **Data & team → Claude connector → Show connector address**.
   If you opened the GitHub Pages copy, type your Netlify address once in the box and
   press **Save relay**.
2. Press **Copy address**.
3. Open **claude.ai** in Chrome → your name → **Settings → Connectors → Add custom
   connector**. Name: `GSSC Tracker`. URL: paste. Press **Add**. Leave the advanced
   settings empty.
4. In a chat, open the **+** / tools menu and make sure GSSC Tracker is on. It then works
   in the Claude phone app too.

**Claude Code:** the app shows the ready-made `claude mcp add ...` line.

## If the address gets out

Press **New address** in the same screen. The old address stops working at once. Remove
the connector in Claude and add the new address.

## If something goes wrong

| Claude says | Fix |
|---|---|
| Wrong connector address | Copy it again from the app; it may have been changed with New address |
| Google asked for a sign-in | In Apps Script, Deploy → Manage deployments → Who has access: **Anyone** |
| Unexpected answer from your Google script | The new `gssc-sync.gs` is not deployed yet: do step 1 again, with **New version** |

Each Claude request takes one or two seconds because Google starts the script each time.

## Tests

The tests run the real `gssc-sync.gs` in a fake Google that redirects the way Google does,
and drive it with the official MCP client, through the relay. They also prove the client
refuses Google's redirect without the relay.

```
cd mcp
npm install
npm test
```
