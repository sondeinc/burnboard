# burnboard

**A live and historical monitor for AI coding agent usage — [OpenAI Codex CLI](https://github.com/openai/codex),
[Claude Code](https://claude.com/claude-code) and [Google Antigravity](https://antigravity.google), side by side.**

[Release notes](docs/release-notes.md)

<img width="1904" height="1370" alt="image" src="https://github.com/user-attachments/assets/b4dc30d5-39fd-44f6-a9dd-6b3ab57b1221" />


burnboard tails the JSONL session transcripts these tools write locally — Codex to
`~/.codex/sessions/`, Claude Code to `~/.claude/projects/`, Antigravity to `~/.gemini/` — and turns
them into a local web dashboard. By default, usage stays on this machine.

Start Burnboard the same way every time. **Live activity** shows the sharing
status. Select it to open **Teams** and change how this workstation shares usage.

- **[LAN team hub](docs/hub.md)** lets workstations connect directly to one private
  hub that manages roles, teams and budgets.
- **[WAN team hub](docs/cloudflare.md)** routes those connections through
  Cloudflare Tunnel for workstations on different networks.
- **[LAN pairing](docs/team-pilot.md)** mirrors usage between two trusted computers.
  Each keeps its own reporting groups and budgets.

All three setups offer read-only MCP reports. Burnboard uses MessagePack for caching,
WebSockets for tunnel connections and an optional tokenizer for offline text counts.

Every view carries an **All agents / Codex / Claude Code** toggle (plus **Antigravity** once its data
is found) and its own **repository picker**:
see one tool or one codebase in isolation, or everything together in a single combined view with
each session badged by which agent ran it. Repository choices are independent per tab, so changing
History does not silently change an Economy comparison.

- **Live activity** — monitor local threads, alerts and remaining quota. Each live panel
  refreshes about every two seconds and shows the current commands and token pace.
- **Subagent lineage** — spawned-by chains up to the root prompt, including Codex's auto-approval
  `guardian` shown nested under the thread it's reviewing.
- **History** — every past session, sortable, with prompt, model, effort, git branch, billed
  tokens and command count, filtered by clicking the period chart above it. Sessions that changed
  models show the exact usage attributed to each model instead of assigning the whole run to the
  first model seen.
- **Investigate** — a local agent flight recorder with a selectable clock timeline, complete
  source-event inspection, cross-session search, evidence pins, saved investigations, notes, and
  editable handoffs. Its real-time **Live Monitor** is optional and off by default.
- **Attention + Worktrees** — deterministic local findings for repeated failures, pending work,
  and stale validation, plus repository/worktree lanes, recorded edit overlaps, and evidence-linked
  outcome trails. Observations never stop or rerun an agent.
- **Spin watch** — an Attention Brief rule for agents that are churning (review-round treadmills,
  merge-gate ceremony), fed by an optional always-on hook that runs inside Codex and Claude Code
  even when burnboard is closed, with a durable episode archive.
- **Trends** — plot tokens or estimated API cost by command or opening request. Select a bar
  to drill into a time period.
- **Usage & cost** — compare Codex, Claude Code and Antigravity by processed tokens or estimated cost. Inspect
  caching, instruction overhead, Claude Code’s saved estimates and the latest account limits.
- **Agents** — the same spend cut by *who* spent it, so agent types can be compared on
  efficiency rather than volume.
- **Economy** — a token-waste audit: which commands dump the most output back into context,
  truncation hits, polling/wait round-trips, and commands re-run unchanged — plus ranked findings
  on what to change, grounded in the tooling you actually have.

It also corrects for quirks the raw numbers don't show — Codex's token counter resetting on
context compaction, `total_token_usage` under-counting long sessions, UTC timestamps, JS-wrapped
tool calls, and (on both sides) separating a request's genuinely *new* tokens from the cached
context resent on every turn.

## Run

Requires Node ≥ 18. Run `npm install` before starting the monitor.

```bash
git clone https://github.com/sondeinc/burnboard
cd burnboard
npm install
node server.js            # -> http://localhost:4317
```

Options: `--port 8080`, `--root /path/to/.codex`, `--claude-root /path/to/.claude`,
`--antigravity-root /path/to/.gemini`, `--no-ai`, `--local-tokens`,
`--no-spin-check`, `--spin-check-only` (see [Installing the agent hooks](#installing-the-agent-hooks)).

`--no-ai` (or `BURNBOARD_NO_AI=1`) disables **Dive deeper**, the optional feature that runs
a Codex or Claude Code agent to analyze the evidence behind a token-usage finding. Burnboard will
not launch an agent or spend tokens on your behalf; the dashboard and its measured findings still
work.

### Run automatically at login

Use Node 24+ and install from the account and environment where your agents
write their transcripts. Stop any existing dashboard or older startup service
using the same port first. Run these commands as your normal user.

```bash
burnboard service install
```

This starts the dashboard immediately and again at login. You can close
all terminals and browser windows. If the client exits, the service manager
or hidden launcher restarts it after about 10 seconds. Sleep, shutdown and
sign-out can interrupt collection.

| Run the command in | Startup mechanism |
| --- | --- |
| Windows PowerShell or Command Prompt | Windows Task Scheduler launches native Windows Node under a hidden Windows Script Host process. |
| WSL | A Windows login task keeps WSL open invisibly while the systemd user manager supervises Node. Requires Windows interop and systemd. |
| macOS | A LaunchAgent in `~/Library/LaunchAgents` runs in your graphical login session. |
| Linux | A systemd user service starts with your user manager. |

Both Windows options require Windows PowerShell, Task Scheduler and Windows
Script Host (JScript). Windows and WSL have separate home folders, transcript
roots and sharing settings. Choose the one where you run your agents.
On macOS, make sure background processes can read the installation and
transcript folders. A terminal's permission to read protected folders may
not carry over to a LaunchAgent.

Open [Teams](http://localhost:4317) once to join your hub if needed.
The installer preserves your saved sharing choice, including sharing off.
Check **Sharing usage** to confirm a successful exchange. Service status
only checks the local processes.

```bash
burnboard service status
```

To remove automatic startup and stop the managed client while keeping
enrollment and history, run the following in the same environment.

```bash
burnboard service uninstall
```

From a checkout, replace `burnboard` with `node server.js`. Use
`--port 4317` with any command to select a specific dashboard port.
The service uses the default transcript folders and dashboard options.
If you use custom roots, keep your existing setup to avoid changing what
gets uploaded. Uninstall and reinstall when moving Burnboard or replacing
the Node executable.

### Change sharing without restarting

A fresh dashboard starts **Standalone · Sharing off**. On **Live activity**,
select the sharing indicator to open **Teams**. Sharing requires Node 24 or
newer and OpenSSL. Check **Data folders** before enabling it. The first sync
includes all available usage history from those folders.

- **Join a team** with a trusted hub invitation, or **Reconnect to hub** with the saved enrollment.
- **Host a hub** on this machine to run the local hub, contribute usage and optionally configure Cloudflare. Use the [private hub guide](docs/hub.md) for a dedicated LAN listener.
- **Pair computers** opens the certificate setup guide. Once paired, select **Enable peer sharing** on both computers.
- **Turn off sharing** stops uploads, reports and any listener hosted by this dashboard. Stopping an integrated hub also disconnects its teammates and tunnel. A separately managed hub continues running.

Switch off before changing modes. The dashboard refreshes automatically.
Enrollment, hub assignments and previous uploads are retained. Reconnecting
backfills usage collected while disconnected. Hub admins manage access and
revocation separately. Peer reporting groups are private filters. The home
indicator shows the last exchange state, including pending, paused, stale or
failed sync. **Sharing usage** confirms a recent exchange. For hub connections
the indicator also shows the last known number of assigned teams when available.
Even an unassigned workstation can upload usage. Check **Teams** for other
stations’ freshness.
[Live thread content stays local](docs/live-sharing.md).

Burnboard remembers the choice per OS account and dashboard port in
`~/.local/state/burnboard/sharing-<port>.json`. Keep the same port, user and
transcript roots across restarts. Default private directories are `hub`,
`spoke` and `pilot` alongside that file. Use one dashboard per state directory.
If you already run with `--hub`, `--spoke` or `--pilot`, the first startup
imports that directory and mode. After that, the saved choice wins even if a
service manager still passes the old flag. You can remove the flag. Without a
saved choice or startup flag, existing credentials alone never enable sharing.
If restore fails, use **Teams** to retry or **Keep standalone** to clear the
saved mode. To change a custom directory, turn off sharing, stop the dashboard
and update the matching absolute path under `dirs` in the settings file.

### Optional offline text-token counting

```bash
npm install --ignore-scripts
node server.js --no-ai --local-tokens
node token-count.js --model gpt-5 /absolute/path/report.json
node token-count.js --encoding o200k_base /absolute/path/report.json
```

`js-tiktoken@1.0.21` is an optional dependency with bundled encoding assets. Installing it
requires the registry once; counting afterward requires no network, API key, inference or report
upload. It works under `--no-ai`. Without it, the monitor still works. Installation with
`npm install --omit=optional` installs the MessagePack cache dependency without the tokenizer.

The Economy view separates `tokenized` logged text from `estimated` outputs and reports UTF-8
bytes for each method. The pinned package's exact model map selects an encoding; unsupported,
missing, Claude, Gemini and future models retain the explicitly labeled characters/4 estimate. We do
not infer an encoding from a model-name prefix. A package mapping is **not verification of the
live consumer**: `consumerMappingVerified` stays false. In particular, this package does not map
`gpt-5.6-sol` or `gpt-6-astra`; selecting `gpt-5` to count their output would be misleading.

The file/stdin command emits a JSON measurement with tokens, UTF-8 bytes, text SHA256,
encoding-asset SHA256, tokenizer version and mapping method. `--encoding` is an explicitly
chosen encoding, not a verified model mapping. Input must be valid UTF-8, including any BOM and
newlines; it is counted whole, with an 8 MiB limit and no silent truncation. Tool-output
special-token spellings are counted as ordinary text. Exit 0 means tokenized, exit 2 means an
explicit estimate, and exit 1 means invalid/unreadable/oversized input.

This measures **logged text**, not total request input, model output generation, image/audio
tokens or billing. Recorded request usage and approximate per-command attribution remain
unchanged. Codex's original-output truncation marker is retained separately from delivered-text
counts. Parser measurements use the tool call's turn model, not the session's first model.
Changing counting mode or tokenizer availability invalidates the rollup cache and rescans it.
Local tokenization costs extra CPU/memory, so it is opt-in; logged texts over 8 MiB fall back to
an explicitly labeled estimate. `npm test` runs the offline counter/parser and `--no-ai` server
tests (install the optional dependency first).

The page is read fresh on every request, so UI changes only need a browser reload — but the
server holds its routes in memory. After pulling a new version, restart the process, or a page
built against new endpoints will sit waiting on routes the running server answers with 404.

### Finding your data

On startup burnboard locates each agent's home directory and prints what it found. Any source
can be absent — it just shows whichever it finds. Antigravity is not mentioned at all until its data
exists or you name a folder for it.

An agent can keep sessions somewhere else: a second account, a moved settings folder, or an app
that gives it a private one. Open **Data folders** at the bottom of any page to see which folders
burnboard reads and how many sessions each holds. To read several, repeat the option:

```bash
node server.js --claude-root ~/.claude --claude-root ~/.claude-work
```

Named folders replace the usual one, so include it if you still want it. A session found in two
folders is counted once. If the folders belong to different accounts, account limits come from the
first one.

**Codex CLI**, in this order:

1. `--root <dir>`
2. `$CODEX_HOME` (the same variable Codex itself honours)
3. `$XDG_CONFIG_HOME/codex`
4. `~/.codex`, then `~/.config/codex`, then the OS app-support dir

It picks the first one containing a `sessions/` directory.

**Claude Code**, in this order:

1. `--claude-root <dir>`
2. `$CLAUDE_HOME` (burnboard's own variable)
3. `$CLAUDE_CONFIG_DIR` (the same variable Claude Code itself honours)
4. `~/.claude`

It reads `projects/<project-slug>/<session-id>.jsonl` and the corresponding
`<session-id>/subagents/agent-*.jsonl` transcripts underneath.

**Google Antigravity**, in this order:

1. `--antigravity-root <dir>`
2. `$ANTIGRAVITY_HOME` (burnboard's own variable)
3. `~/.gemini`, plus the folders T3 Code keeps for its Antigravity providers in
   `~/.t3/userdata/providers/antigravity/`

The folder can be the parent or a single app folder inside it. burnboard reads the desktop app, CLI,
IDE and editor-extension folders (`antigravity`, `antigravity-cli`, `antigravity-ide`,
`antigravity-acp`). In each one it uses `brain/<id>/.system_generated/logs/transcript_full.jsonl`, or
`transcript.jsonl` when there is no full copy.

Some details exist only in Antigravity's SQLite files under `conversations/`: branch, repository,
thinking tokens, and the model name for editor sessions. burnboard opens them read-only and never
writes in that folder. If a database is in use, it reads a private temporary copy and then deletes it.
This needs Node 22.5 or later. Without it those details show as unavailable, and editor sessions,
which then have no model, are unpriced. The database layout is not documented by Google, so a future
Antigravity release could have the same effect.

## What it shows

Start with **Live activity** to see what is running or needs attention. Choose **Usage & cost** for totals, comparisons and account limits. **History** lists past sessions. The other tabs are **Investigate**, **Worktrees**, **Trends**, **Agents** and **Economy**. **Teams** manages sharing and reporting groups.

### Investigate

Open **Investigate** directly or follow an `investigate →` link from Activity. Burnboard builds a
separate, disposable local index; it never modifies the original transcripts. Search
messages, tool inputs and results, paths, and recorded identifiers, then filter by repository,
worktree, agent, model, event type, or time. Open the exact original record, pin useful evidence,
add notes, and preview an editable, size-bounded Markdown handoff.

The **Live Monitor** control is an explicit opt-in. When enabled, one localhost event stream
indexes complete records appended to recently active logs. New arrivals update the timeline while
preserving selection, focus, and reading position; following the newest event is a separate choice.
Turning the monitor off closes the stream and stops continuous scanning.

Live Monitor does **not** launch an agent, call a model, consume model tokens, execute or
rerun commands, stop an agent, or send a notification. The separate **Dive deeper** action in
Economy is the only feature that can ask an installed assistant to interpret evidence, and it runs
only after an explicit click. See
[`docs/investigation.md`](docs/investigation.md) for limits, privacy boundaries, API routes, and the
reproducible performance fixture. [Spin watch](#spin-watch) is a separate, optional hook that
runs inside the agents; it is not part of Live Monitor.

### Attention brief

**Live activity** puts **Spin watch** directly above the running threads. Its 24-hour
summary shows the top unacknowledged thread, why it was flagged and its current status.
Open it to review the evidence. Select it again to return to the compact view.

**Attention brief** shows the open finding count and time interval alongside Spin watch.
Expand it to see all enabled rules, change settings or review activity since your last visit
or over the last 1, 8, 24 or 72 hours. Spin watch has its own time selector, so reviewing
a flag leaves your saved brief interval intact. The brief groups activity by repository and working
directory, then shows the highest-priority twelve findings first. **Show all** reveals the rest of
the bounded response.

The rules are deliberately narrow and deterministic:

- **spin watch**: an agent kept a churn-like pattern over its last ~120 actions (see
  [Spin watch](#spin-watch));
- the same normalized command produced an equivalent recorded failure more than once;
- the same command and equivalent result repeated at least three times (which may be intentional
  polling, not a defect);
- an identifiable tool call has had no paired result for at least two minutes;
- a direct completion-like claim has no recorded successful validation, or a relevant edit was
  recorded after the latest successful validation; and
- an explicit child session's latest recorded activity has no later acknowledgement recorded in
  its parent.

Every finding names its trigger, severity rationale, time interval, uncertainty, and supporting
events. **Investigate evidence** opens those records in the flight recorder. Acknowledge, dismiss,
snooze, and per-rule controls stay in browser storage; they do not change transcripts or agent
behavior. “No acknowledgement recorded” never means Burnboard knows a result was ignored.

Spin watch findings sort to the top, and each churning session is **one card**: that session's
other findings in the same time span (repeated commands, repeated failures, long waits, and so on)
nest under it as supporting evidence. Sessions without a spin finding render as before. A spin card
shows the plain-English reasons (for example “review round 23”, “5 heavy gate runs in 2 h”,
“1 new file in the last 120 actions”, “same command 6 times in a row”), the score history, the
archived evidence trail, nearby human messages, and the outcome: merged, converged, abandoned, or
you called it out once the episode has ended. While it is still open, the card says **active** (the
thread's last recorded action or message was at most 5 minutes ago, the same clock as the Activity
tab's idle dot), **idle since HH:MM** (local time, with the date when it was not today), or
**abandoned** after 12 hours with no activity. The label is worked out when the brief loads and
updates while the page stays open; the `outcome` field in `/api/spin/summary` and the brief's
findings uses the same words. **Investigate evidence** opens the session in the flight recorder.

The **Since** picker adds **All time (archived)**, which lists every archived spin episode,
including sessions whose transcripts are gone (Claude Code deletes transcripts after about 30
days); those cards say so and show the archived trail instead. A small **Spin** counter in the
header, visible on every tab, counts unacknowledged spin findings from the last 24 hours and opens
the brief filtered to spin. Spin settings sit under **Rule controls** next to the per-rule
checkboxes.

### Spin watch

Spin watch detects coding agents that are churning or spinning. Churn in long agent sessions is
often review-round treadmills and merge-gate ceremony made of commands that *succeed*, so failures
are not the signal. The scorer looks at the last ~120 actions and combines five signals, each
ranked against reference distributions that ship in `lib/spin-reference.json` (so every live score
uses the same 0–1 scale):

- share of commands that are process ceremony (re-merging or rebasing on main, polling CI checks,
  regenerating files, lint-fix loops, review and receipt bookkeeping);
- few new files touched;
- the highest “round N” / “pass N” mentioned;
- waiting per action (calls that wait on a helper agent or a still-running command); and
- near-repeat commands (the same command with only numbers, paths, or ids changed).

The equal-weight mean is smoothed over the last three readings. **Watch** starts at 0.70 and
**alert** at 0.85. Two extra rules apply: a review round of 40 or more is an alert (20 or more is a
watch), and the same command five or more times back-to-back is an alert (repeated polling is
reported as waiting instead). Claude Code is less calibrated and is capped at watch by default.
The thresholds and reference distributions were calibrated on the author's own transcripts, so
treat a finding as a prompt to look, not proof; recalibrate on your own hand-labeled sessions with
`scripts/spin-calibrate.js` (and rebuild the reference with `scripts/spin-reference.js`).

**The sensor is an optional hook.** `bin/spin-hook.js` runs after each tool call
(PostToolUse) inside Codex and Claude Code, even when burnboard is closed. It reads only the bytes
appended to the transcript since its last run (on a first call into a very large transcript it
starts from the last ~8 MB), always exits successfully, prints nothing unless it is nudging the
agent, and logs its own errors to `~/.local/state/burnboard/spin/hook-errors.log`. Typical runs take
50–70 ms. It never blocks or stops an agent.

**Antigravity has no spin watch.** It does have [hooks](https://antigravity.google/docs/hooks.md), but
its PostToolUse hook can only replace a tool's output. It cannot add a note beside it, which is how the
nudge works. The scoring also has not been calibrated on Antigravity transcripts.

It keeps its state under `~/.local/state/burnboard/spin/`:

- `sessions/` — a small per-session state file (byte offset, the last ~200 compact actions,
  recent readings, last-notified levels);
- `events.jsonl` — an append-only log of level changes, callouts, toasts, and nudges; and
- `episodes/` — the durable **episode archive**: one file per session with ids, repository,
  title or first request, parent/root ids, start/peak/end times, peak score and level, reasons,
  score history, a capped trail of ~120 actions (time, operation, command skeleton, outcome or first
  error line, file), nearby human messages (truncated), and the outcome. No full outputs are kept.

Your own callouts (“churning”, “spinning your wheels”, “going in circles”, “over and over”) are
detected in your messages and recorded on the episode, which labels it “you called it out”.
Instructions such as “keep churn to a minimum”, “PR churn”, and UI spinners are ignored. A callout
with no episode is recorded as a **miss**. If you keep your own hand labels in
`~/.local/state/burnboard/spin/seed-labels.json` (or point `BURNBOARD_SPIN_SEED_LABELS` at a file),
the backfill attaches them, with their notes, to the matching archived sessions; the calibration
script reads the same file. Nothing is seeded without it.

#### Installing the agent hooks

Installing changes your Claude Code or Codex configuration, so it is a separate, explicit step.
Run the installer from the burnboard checkout you intend to keep: each hook records the absolute
paths of this checkout and its current Node binary. Hook and service installers prefer the Homebrew
`<prefix>/opt/<formula>/bin/node` path for a versioned Cellar binary, then try
`~/.local/bin/node`. A link must resolve to the selected binary. Otherwise the original path
is kept. The hook installer's `--node <path>` records the path exactly as given. The first command in every path below is a dry
run; it prints the exact JSON entry without changing anything. The `--yes` command makes a
timestamped backup, writes the entry, and validates the resulting file. Each installed entry runs
the sensor after every tool call with a five-second timeout.

##### Enable Spin watch for Codex

1. From the burnboard checkout, preview and install only the Codex hook:

   ```bash
   node scripts/spin-install.js --only codex
   node scripts/spin-install.js --yes --only codex
   ```

   This adds one `PostToolUse` entry to `~/.codex/hooks.json`. It preserves all existing hooks and
   does not edit `~/.codex/config.toml`.

2. Approve the exact hook definition. Start Codex in a terminal, even if you normally use Codex in
   Zed, VS Code, or another editor:

   ```bash
   codex
   ```

   At the Codex prompt, type `/hooks`. Find the new or changed `PostToolUse` entry from
   `~/.codex/hooks.json`, inspect its absolute Node and `spin-hook.js` paths, and trust/enable it.
   Codex skips a new or changed non-managed hook until you do this. See the official
   [Codex hook trust documentation](https://learn.chatgpt.com/docs/hooks#review-and-trust-hooks).
   Type `/quit` when the hook shows as trusted.

3. Fully restart every Codex process that should use the hook. If Codex runs inside an editor,
   restart the editor or its Codex host—not only the visible chat. Open a fresh Codex thread and
   ask it to perform one tool call, such as reading a file.

4. Verify the Codex path:

   ```bash
   node server.js --spin-check-only
   ```

   The report should show the Codex hook installed, the Codex approval current, and Codex hook
   activity after that tool call. If Claude Code is installed but its hook is still missing, this
   command can exit non-zero even though the Codex lines are green. That is expected if you
   intentionally install only Codex on a machine that also has Claude Code; otherwise complete the
   Claude steps below.

##### Enable Spin watch for Claude Code

1. From the same permanent burnboard checkout, preview and install only the Claude Code hook:

   ```bash
   node scripts/spin-install.js --only claude
   node scripts/spin-install.js --yes --only claude
   ```

   This adds one `PostToolUse` entry to `~/.claude/settings.json` and preserves all existing
   settings and hooks. Claude Code does not use Codex's separate `/hooks` trust store.

2. Quit and restart Claude Code so there is no ambiguity about whether the open session reloaded
   `settings.json`. Open a fresh Claude Code thread and ask it to perform one tool call, such as
   reading a file.

3. Verify the Claude Code path:

   ```bash
   node server.js --spin-check-only
   ```

   The report should show the Claude Code hook installed and Claude Code hook activity after that
   tool call. It can still exit non-zero if Codex is installed but its hook or approval is missing.

##### Enable both agents in one pass

Instead of running the two `--only` paths, preview and install both hook entries together:

```bash
node scripts/spin-install.js
node scripts/spin-install.js --yes
```

Then complete Codex's `/hooks` approval, restart both agent hosts, make one tool call in each, and
run `node server.js --spin-check-only`. When the full setup is healthy, the output shrinks to one
`Spin watch: ready` line.

##### Enable notifications and agent nudges, not just scoring

Installing the hook starts local scoring, but it does not automatically send guidance to an agent.
The default **Agent nudge → Mode** is **shadow (log only)**. To deliver nudges, start burnboard,
open **Attention Brief → Rule controls → Spin watch settings**, and set **Agent nudge → Mode** to
**nudge the agent**.

With the defaults, **Claude Code threads can never be nudged or notified**: **Claude Code at most**
is **watch**, while both **Agent nudge → At** and **Desktop notifications → At** start at **alert
only**. Choose the behavior you want explicitly:

- set **Claude Code at most** to **alert** to let Claude reach both alert-only channels; or
- keep Claude capped at watch and set **Agent nudge → At** to **watch or alert** for agent nudges,
  **Desktop notifications → At** to **watch or alert** for Windows toasts, or both.

For actual agent nudges, **Agent nudge → Mode** must also be **nudge the agent** rather than the
default **shadow (log only)**.

These notification settings are read on every hook run and do not require a rescore. A nudge is
event-driven after a tool call, not periodic; see the settings explanations below for the exact
once-per-level behavior.

##### Verify, backfill, and open the brief

Every time `node server.js` starts, it prints the same **Spin watch** setup report after the startup
banner. The report checks both hook files and their paths, the Node binary, Codex trust, last hook
activity, recent hook errors, notification and nudge settings, and backfill status. The same
copyable report appears at the top of **Spin watch settings** in the brief.

When `node server.js` runs interactively and finds a missing or stale hook path, it offers to install
or repair it. If both agents need attention, choose Codex, Claude Code, both, or skip; if only one
does, answer yes or no. Skipping is always the default and does not stop the dashboard. After an
installation, startup prints the remaining agent-specific action: trust the Codex hook through
`/hooks` and fully restart Codex or its editor host; restart every Claude Code session or host so it
reloads `settings.json`.

```bash
node server.js --spin-check-only   # print the status and exit; non-zero if something is missing
node server.js --no-spin-check     # start without the check
```

Optionally score existing transcripts so the brief has historical episodes immediately:

```bash
node scripts/spin-backfill.js
```

Then start the dashboard from this same checkout:

```bash
node server.js            # -> http://localhost:4317
```

The hook keeps scoring and archiving while the dashboard is closed; the dashboard is only needed
to view results. After an agent's next tool call, its state file appears or updates under
`~/.local/state/burnboard/spin/sessions/`, and `hook-errors.log` in the same folder should stay
quiet.

**Moving or upgrading.** The hook entry records the absolute paths of this checkout and of the
Node binary. A recorded Homebrew opt path follows upgrades of the same formula. If an older
hook still names a versioned `Cellar` path with a matching opt link, accept the terminal setup
repair to switch to that link. Reapprove the changed Codex hook and restart affected hosts. After
moving or re-cloning burnboard, or switching to another Node install, uninstall and reinstall from
the new location, then repeat the Codex `/hooks` approval and restart every affected agent host:

```bash
node scripts/spin-uninstall.js --yes && node scripts/spin-install.js --yes
```

`node scripts/spin-uninstall.js --yes` on its own removes only the spin entries. Both scripts accept
`--claude-settings`, `--codex-hooks`, `--hook`, and `--only claude|codex`.

#### Settings

`~/.config/burnboard/spin.json` is created with these defaults on first use. Edit it directly or
under **Rule controls → Spin watch settings** in the brief; the hook reads it on every run.

```json
{
  "enabled": true,
  "desktop": { "enabled": true, "minLevel": "alert", "cooldownMinutes": 60 },
  "agentNudge": { "mode": "shadow", "minLevel": "alert" },
  "thresholds": { "watch": 0.70, "alert": 0.85, "reviewRoundWatch": 20, "reviewRoundAlert": 40, "backToBackRepeat": 5 },
  "claudeMaxLevel": "watch",
  "ceremonyPatterns": ["git merge[^|;&]*origin/(main|master)", "gh pr (view|checks)", "codegen", "…"],
  "gatePatterns": ["pre-?merge", "ci:\\w+", "verify\\w*", "…"],
  "mergePatterns": ["\\bgh pr merge\\b", "\\bglab mr merge\\b"],
  "reviewHelperPatterns": ["review", "audit", "critic", "…"],
  "sources": { "codex": true, "claude": true },
  "episodes": { "retentionDays": null },
  "activity": { "activeMinutes": 5, "abandonHours": 12 },
  "dashboardUrl": "http://localhost:4317"
}
```

What each setting means and how it is calculated; the brief shows the same text in each setting's
(i) pop-up.

<!-- spin-help:start (generated from lib/ui/spin-help.js by scripts/spin-help-readme.js; do not edit by hand) -->

- **How the churn score is calculated.** Every 40 actions (a command or tool call, a file edit, or a helper-agent launch) spin watch takes a reading over the last three blocks of 40, about 120 actions. It measures the five signals below and compares each with the reference sessions that ship with burnboard, so each becomes “higher than X% of sessions”, a number from 0 to 1. The five are averaged with equal weight, and the churn score is the average of the last three readings, so a thread needs about 120 actions before it gets one.
  - *Process ceremony share.* The share of recent commands that are process upkeep rather than new work: merging main back in, rebasing, pulling or fetching (git pull, git fetch, git ls-remote), worktree add, list or prune, checking a PR or CI run (gh pr view or checks, gh run view, watch or rerun, gh workflow run), regenerating files or codegen, lint-fix and format runs, snapshot updates, and review-round, receipt, attestation or changeset bookkeeping. Which commands count comes from the ceremony pattern list in spin.json, which you can change. Example: 30 such commands out of 60 is a share of 50%.
  - *New files touched.* How many files the agent edited for the first time in this session during those ~120 actions. This signal is flipped: fewer new files is more churn-like, so an agent that edits nothing new for 120 actions scores high here.
  - *Highest review round mentioned.* The highest round number seen so far in the session. It comes from the start (first 400 characters) of the agent’s own messages when they say “round N”, “pass N” or “rnd N”, and from helper-agent names that match the review-helper list (by default names containing review, audit, critic, verif, adversar, quality or edge) and contain a number of up to three digits. Example: “Starting review round 14” or a helper named “audit-14” counts as round 14.
  - *Waiting per action.* How many times the agent waited, divided by the number of actions. A wait is a call that waits on a helper agent or on a command that is still running (in Claude Code: checking background output or a monitor). Example: 30 waits over 120 actions is 0.25 per action. Polling commands such as git status or sleep are not counted here; repeated, they show up as near-repeats.
  - *Near-repeat commands.* The share of commands that repeat the “shape” of a command from the last 160 actions. The shape is the command with numbers, commit hashes, ids, temporary paths and repository or worktree paths replaced, and leading cd, export and environment settings removed. Example: “gh pr checks 812” followed later by “gh pr checks 815” is a near-repeat.

- **Watch score threshold.** A thread is marked “watch” when its churn score reaches this number (default 0.70). The score looks at the agent’s last ~120 actions and measures five signals; each is compared with a reference set of past sessions, so it becomes “higher than X% of sessions”. The five are averaged with equal weight and smoothed over the last three readings: 0 means calm, 1 means as churn-like as the worst sessions on record. Example: 0.70 means the five signals sit, on average, higher than 70% of the reference sessions. Raising it means fewer false alarms but catches churn later; lowering it catches churn sooner but flags more ordinary work.
  Rescore: yes. This setting is part of the scorer version, so after a change the brief offers “Rescore now”; threads scored before the change keep their earlier scores until you rescore.

- **Alert score threshold.** A thread is marked “alert” when its churn score reaches this number (default 0.85); it must be at least the watch score. It is the same churn score as the watch threshold: the last ~120 actions, five signals each ranked against past sessions, averaged equally and smoothed over three readings, from 0 (calm) to 1 (as churn-like as the worst sessions on record). Example: 0.85 means the signals sit, on average, higher than 85% of the reference sessions. Raising it means fewer false alarms but alerts on churn later (or leaves it at watch); lowering it alerts sooner but more often on ordinary work.
  Rescore: yes. This setting is part of the scorer version, so after a change the brief offers “Rescore now”; threads scored before the change keep their earlier scores until you rescore.

- **Review round watch.** A thread is marked at least “watch” when a review round of this number or higher (default 20) appears as current work in its recent activity, whatever its churn score. Current work uses language such as “starting round 23”, “now on pass 23” or “round 23 found another issue”, or a review-helper name that says so explicitly, such as “review-round-23”, “audit-r23” or “critic pass 23”. Historical or ambiguous mentions such as “previous work went through round 23” still inform the normal churn score but do not trigger this immediate rule. Cards caused by agent prose show the exact current-round statement that matched. Only current rounds seen in about the last 200 actions count, so an old round stops counting once the thread moves on.
  Rescore: yes. This setting is part of the scorer version, so after a change the brief offers “Rescore now”; threads scored before the change keep their earlier scores until you rescore.

- **Review round alert.** A thread is marked “alert” when a review round of this number or higher (default 40) appears as current work in its recent activity, whatever its churn score; it must be at least the watch round. Rounds are read the same way as for the watch rule: explicit current language in the agent’s messages or an explicit round in a review-helper name, seen in about the last 200 actions. Historical and ambiguous mentions affect only the normal score. Example: “Starting round 41” is marked alert, while “the prior work went through round 41” is not.
  Rescore: yes. This setting is part of the scorer version, so after a change the brief offers “Rescore now”; threads scored before the change keep their earlier scores until you rescore.

- **Same command in a row.** When the agent runs exactly the same command this many times in a row (default 5), the thread is marked “alert” and stays there for the next 80 actions. “The same” means identical text: any file edit, helper launch or different command in between restarts the count, and commands that differ only by a number don’t count here (they feed the near-repeat signal instead). Waiting and look-only commands, such as sleep, git status, gh pr checks, ls, cat, grep or reading a file, never trigger this alert: when one repeats five or more times in a row, the card reports it as waiting (“waiting: the same check 6 times in a row”) instead.
  Rescore: yes. This setting is part of the scorer version, so after a change the brief offers “Rescore now”; threads scored before the change keep their earlier scores until you rescore.

- **Claude Code at most.** The highest level a Claude Code thread can reach (default watch), because spin watch is less well calibrated on Claude Code transcripts. A Claude Code thread that would be higher is shown at this level, and its card says “capped at watch for Claude Code”. Choose calm (off) to never flag Claude Code threads, or alert to treat them like Codex. Watch out: notifications and nudges fire only at their own “At” level. If this cap is below that level (for example the defaults: capped at watch, notifications and nudges at alert only), Claude Code threads are never notified or nudged.
  Rescore: yes. This setting is part of the scorer version, so after a change the brief offers “Rescore now”; threads scored before the change keep their earlier scores until you rescore.

- **Desktop notification level.** Which level shows a Windows toast (through the built-in Windows notification API; nothing to install): alert only (default), or watch or alert. A session notifies only when its level goes up, at most once per level in each episode and never within the cooldown. The toast names the tool, repository, session title, level and top reasons, and clicking it opens the Attention Brief filtered to spin watch. Claude Code threads never go above “Claude Code at most”. If that cap is below this level, as with the defaults (cap at watch, this setting at alert only), Claude Code threads are never notified.
  Rescore: no. This setting does not change scores, so changing it never needs a rescore.

- **Notification cooldown.** The shortest gap between two toasts for the same session, in minutes (default 60; 0 means no gap). If the level rises again during the cooldown, for example from watch to alert, the toast waits: it appears on the agent’s next action after the cooldown ends, if the level is still up.
  Rescore: no. This setting does not change scores, so changing it never needs a rescore.

- **Agent nudge mode.** What spin watch tells the agent itself. Off: nothing. Shadow (default): it only writes the message it would have sent to its event log (events.jsonl), so you can see what a nudge would say. Nudge: it adds the message to the agent’s context after a tool call, once per level in each episode. It is event-driven, not periodic: there is no nudge cooldown or repeat-every-N-minutes interval. A card shows the delivered-nudge count, the latest receipt, and an expandable history; shadow entries are not counted as delivered. It never stops or blocks the agent. The message is: “Spin check: (the top reasons). Pause and post to the user: the original goal, what is concretely left, and whether another round/gate is worth it. Continue only if you can justify it.”
  Rescore: no. This setting does not change scores, so changing it never needs a rescore.

- **Agent nudge level.** Which level sends the nudge (or, in shadow mode, logs it): alert only (default), or watch or alert. Each episode is nudged at most once per level, when its level goes up. Claude Code threads never go above “Claude Code at most”. If that cap is below this level, as with the defaults (cap at watch, this setting at alert only), Claude Code threads are never nudged.
  Rescore: no. This setting does not change scores, so changing it never needs a rescore.

- **Episode retention.** How many days archived episodes are kept. Blank (default) keeps them forever. With a number, the hook checks at most once a day and deletes episodes that ended (or were last active) more than that many days ago, along with missed callouts that old; a session’s own hand label is kept. Example: 90 keeps about three months of history.
  Rescore: no. This setting does not change scores, so changing it never needs a rescore.

- **Pattern lists.** Four lists of regular expressions, set in spin.json (the settings form does not edit them). Ceremony patterns mark process-ceremony commands; gate patterns name heavy check scripts (a package, node or shell run of one counts as a gate run, and a card can say “3 heavy gate runs in 40 min”); merge patterns mark a successful merge, which can label the episode “merged”; review-helper patterns mark helper names whose numbers count as review rounds. The built-in lists are project-neutral, and each list you set replaces its built-in list, so add your own project’s command names there.
  Rescore: yes. This setting is part of the scorer version, so after a change the brief offers “Rescore now”; threads scored before the change keep their earlier scores until you rescore.

- **Activity timers.** Set in spin.json as activity.activeMinutes (default 5) and activity.abandonHours (default 12). They only change how an open episode’s card reads: “active” while the thread’s newest recorded event is at most that many minutes old, then “idle since HH:MM”, then “abandoned” once that many hours pass with no activity.
  Rescore: no. This setting does not change scores, so changing it never needs a rescore.

<!-- spin-help:end -->

#### Scorer versions and rescoring

Every scorer state, archived episode and backfill manifest entry records the **scorer version**
that produced it: a short hash of `lib/spin.js`, `lib/spin-reference.json` and the scoring settings
(`thresholds`, the four pattern lists, `claudeMaxLevel`). Notification, nudge, source, retention,
activity-label and UI changes do not change it; neither do comment-only edits or line endings.

Nothing is rescored at server start or when the brief loads; the dashboard only reads the archive.
Re-running the backfill skips unchanged transcripts (same size, mtime and version) and transcripts
the hook has already consumed, scores grown transcripts incrementally from their stored state, and
rescores in full only transcripts scored by an earlier version (or rewritten, or never seen). When
the version changes, the brief says how many threads are waiting and offers **Rescore now**, which
runs one background backfill with a progress bar. Episodes whose transcripts are gone keep their
original version and are marked as scored by an earlier version; episodes a rescore no longer
finds are kept and marked superseded rather than deleted. `--force` rescores everything.

### Worktrees

The **Worktrees** tab groups indexed sessions into repository and recorded-working-directory lanes.
Full paths remain available, while compact labels keep large groups readable and collapsible.
Worktree-shaped paths are identified only as path observations—Burnboard does not claim that a
directory is registered with Git.

Recorded parent/child identifiers produce solid explicit relationships. Sessions grouped only by
repository or working directory use a dashed inferred relationship and explain that basis.
Recorded intervals are labeled parallel, sequential, or unclassified; running, idle, ended, and
unknown states retain their last-seen time.

When two overlapping sessions record edits to the same repository-relative path, Burnboard shows
an **observed edit overlap** with links to both sources. That is coordination evidence, not proof of
a merge conflict.

### Outcome and verification trail

Each Investigate session separates the first recorded request, observed changes, completion-like
claims, command results, validation, commit commands, integration commands, and delivery commands.
A successful command, successful test, agent claim, commit attempt, merge attempt, and deployment
attempt remain independent states. Absence of a recorded error never becomes success.

Validation shows its command, recorded scope, result time, revision or working-state identity when
available, and whether subsequent edits made it historical for the current recorded state. The
present filesystem is never substituted for a missing historical snapshot. A developer can add an
**Accepted**, **Needs work**, **Abandoned**, or **Unknown** assessment and a note; this human outcome
remains separate from agent claims and automated checks.

### Deterministic-analysis coverage

Release Two analyzes at most the newest 300 indexed sessions and the newest 5,000 events per
session while retaining its first request. Findings are capped at 250, observed overlaps at 200,
and each outcome category at 200 records. The API reports analyzed, returned, matched, truncated,
and omitted counts, while the UI surfaces the relevant archive and finding limits rather than
silently implying complete coverage.

Spin watch findings are different: they come from the spin watch episode archive, not from this
analysis, so they are not limited by these session, event, or finding caps, and they remain
available after a transcript is deleted. The overview reports them separately as `spinCoverage`.

The local, loopback-only API is source-read-only; its control endpoint can pause derived indexing
but no route modifies an agent transcript:

- `GET /api/flight/overview` returns the attention brief, findings, worktree lanes, overlaps, and
  coverage;
- `GET /api/flight/session?session=…` returns the bounded outcome and verification trail;
- `GET /api/flight/overview?archive=1` lists every archived spin episode;
- `GET /api/spin/summary` feeds the header indicator, and `GET`/`PUT /api/spin/config` reads and
  validates the spin settings (the only file any of these routes writes); and
- `/api/investigate/*` provides status, sessions, evidence search, original-record inspection, and
  the opt-in Live Monitor stream.

### Reading the charts

Choose **Stack by model** to see which models contributed to each interval in
**Usage & cost**, **History**, **Trends**, command charts and live **Pace** charts.
The colors match across views. Hover over an interval to see the breakdown.
In **Usage & cost**, this works for local and shared providers as well as comparisons.
Each line keeps its own total. In **Requests** and session details, each bar represents
one request, so its color identifies the model and the tooltip still lists token types.

Trends, History and the per-command panels share one interaction, so the same two gestures work
everywhere.

**The chart picks *when*.** Every bar is a bucket. Clicking one filters the table below it and
opens the next granularity down, scoped to what you clicked: month → week → day → hour. An hour
is the floor; clicking one filters rather than drilling further. The levels you came through stay
on screen, collapsed, so a sibling bucket is always one click away, with the bar you picked
highlighted. `↺` steps back one level and `clear` returns to everything; both are offered on an
empty slice too, so a stray click is never a dead end.

Bar width follows the bucket count, so three months are readable and ninety days stay narrow.
Day, week and month charts group sessions by start date. Below a day, Trends groups
requests and commands by their own timestamps. A session that spans midnight can contribute
usage to several days when you drill into the hourly view.

**The table picks *what*.** Clicking a row plots just that command, prompt or invocation in the
charts above, shown as a chip you can clear on its own. The two filters compose: one time slice,
one subject.

Pick a slice the plotted row never ran in and the slice wins: the row filter is dropped and you
land on what actually ran then, rather than on empty charts and empty tables with nothing to say
why. The scope bar names what it let go, so the reset is never silent.

### Live activity

Expand **Workstation** for CPU, memory, GPU, video memory and home disk
readings. Check one or more resources and choose a time range. Hover or use
the arrow keys to compare their peaks with the peak number of running local
threads in each interval. This count covers all agents, regardless of filters.

Under **Active threads**, check any combination of **Workstation overlays**.
They apply to both the **Requests** and **Pace** charts. Each chart shows the
token total and color key above the plot. Read tokens on the left (tokens per
hour in **Pace**, cumulative billed tokens in **Requests**) and peak
utilization on the right. Hover for values or click to jump to that time in
the thread. Uncheck all resources to show tokens alone.
These choices are independent of the expanded Workstation chart.

**Pace** shows the peak in each time interval. **Requests** shows the peak since
the previous request, looking back at least 10 seconds and at most 5 minutes so
a long idle stretch is not charged to the next request. Requests without a
sample leave gaps. Machine-wide activity can come from other applications.

Burnboard samples about every five seconds while a dashboard is connected.
It keeps up to 24 hours of local samples in memory. Reloading the page keeps
the chart, restarting the server clears it, and missing samples leave gaps.
**Pause** freezes the display. An unavailable reading appears as a dash.

| Platform | What the local panel measures |
| --- | --- |
| Linux | CPU activity, load, memory available, swap, home filesystem space, I/O wait, resource pressure and CPU package temperature when exposed. NVIDIA driver and AMD DRM counters supply GPU readings where available. |
| WSL | Linux environment readings plus the host GPU when the NVIDIA driver is available. Run Burnboard with Windows Node for Windows-wide CPU and RAM. |
| Windows | CPU, physical memory, home volume and NVIDIA driver readings. Without NVIDIA readings, Burnboard tries Windows GPU engine counters and shows utilization of the busiest engine per adapter. |
| macOS | CPU, load, home volume, swap and an estimate of memory use from free, inactive and speculative pages. GPU activity appears when the driver exposes device utilization through I/O Registry. Unified memory has no separate VRAM gauge. |

The main GPU and VRAM meters use the highest percentage observed across
devices for each metric. Driver support determines whether temperature,
power and dedicated video memory are available. Disk usage measures the
filesystem containing your home directory. Reserved blocks can reduce the
space available to your account.

**Teams → Share utilization** is off by default for each hub enrollment.
When enabled, the workstation sends rounded CPU, memory, GPU, VRAM and disk
percentages plus a WSL indicator at opt-in and after usage syncs, normally
once per minute. People who share a reporting team with the workstation
and hub admins can see the latest readings under **Teams → Workstations**.
Each workstation controls its own setting. The hub keeps the latest sample
in memory for up to two minutes. **Stop sharing utilization** withdraws
the sample and leaves usage sharing on. If disconnected, the last sample
expires automatically. Thread counts, chart history, hardware identifiers,
sensor details and agent content stay local. Direct peer pairs keep their
utilization local.

The local thread list refreshes every two seconds. The quota strip shows remaining capacity
for the selected providers. **Limits & resets** opens account details in **Usage & cost**.
The count above the threads includes tokens from the displayed live sessions across their
lifetimes. For a calendar total, choose **Today’s usage & cost**. The pilot’s **Compare teams
in Usage** shortcut opens a report for the past 24 hours.

One panel *per active agent* (any session written to in the last 15s, or mid-turn). Collapsed
by default so many agents fit on one screen; click the **details** chip — or anywhere on the
header row — to expand.

Subagents show their **lineage** — `spawned by <parent> › <grandparent> › … › this` — walked up
`parent_thread_id` to the root user prompt, each hop clickable. Codex's auto-approval reviewer
appears here as a `guardian` child of the thread whose actions it's vetting.

Collapsed shows: title, age, active-turn flag, a one-line token/ctx/cmd/turn summary,
project · model · effort · tier, the latest message, and the **consumption-over-time chart**
(cumulative tokens as area/line, per-request tokens as stacked bars).

**Clicking a chart opens the timeline at that moment.** The x-position maps back to a timestamp,
and the nearest event is scrolled to and highlighted. An Activity panel has no timeline of its
own, so its chart opens that session's detail panel first; inside the panel the chart stays
pinned to the top, since the first jump would otherwise scroll away the thing you aim the second
one with.

Expanded adds: cwd + full badges, the full **session prompt** and latest message, the token
breakdown (total / ctx window / in / cached / out / reasoning), and two tables —

- **Commands, latest first**: time · command · Δ tokens (consumed after that step) · running total
- **Consumption by base command**: the same commands grouped by base verb with parameters
  stripped (`git status`, `sed`, `apply_patch`, `rg`, …) — runs + summed Δ tokens, biggest first.
  Tallied as commands arrive rather than from the Commands table above it, which is a ring buffer
  capped at the last 300 calls — a long session's rollup would otherwise describe only its tail.
  A `tokens` / `list rate` tab switches the column between token counts and dollars

"% ctx" is the last request's input tokens over the model context window (real occupancy).

**Billed tokens vs. the raw counter.** Codex's `total_token_usage` is per-context-window: it
drops back to ~0 whenever the conversation is compacted, so a long session's raw counter
sawtooths and *undercounts* the total. burnboard instead tracks its own monotonic running sum of
per-request tokens (`last_token_usage`) — that's the "billed tokens" figure and the consumption
chart's line. Compaction points are marked on the chart with a dashed rule.

**What the bars are made of.** Each bar is one request, stacked over the four disjoint buckets it
is billed in: cache read, cache write, input, output. Cache read — the conversation resent every
turn — is typically 90–99% of the total, which is why an unstacked bar looked much the same turn
after turn: it was really plotting how large the conversation had grown, which the line already
says. It sits muted at the base so the buckets billed at full rate read against the bar's top
edge. Codex bills no cache creation, so that segment is absent there. Hovering a bar gives the
exact split.

**The x axis counts requests, not clock time.** Each slot is one request, evenly spaced. Agent
sessions are bursty — six idle hours then forty requests in five minutes — and on a time axis the
idle stretch eats the plot while the burst is crushed into a few pixels at the right edge. On a
usage axis the forty requests get forty bars. The labels below give each position's real time,
and clicking still lands on a real moment: each slot carries its own timestamp, so a click picks
the slot rather than interpolating across a gap the chart no longer draws.

Hovering the prompt line (or a card's `$` command line) pops the **full command history for the
current turn** — every command and follow-up the agent has run since the last `task_started`,
with per-step token deltas.

**Other live sessions** — compact cards for everything else touched in the last 15 min,
subagents nested under their parent, dot = 🟢 running / 🟡 idle.

### History

**Hour / Day / Week / Month** toggle, vendor/model hierarchy and effort filters, subagents optional. A
tokens-per-bucket chart sits above the table and is the date filter — click a bar to scope the
table to it and drill into its hours. Opens on the most recent bucket.

Table of every session in that slice (started, thread, prompt, project, model, kind, billed
tokens, commands) with a totals bar. **Click any column header to sort.** Click a row for the
detail panel: full message/tool/reasoning timeline, the consumption chart, base-command
breakdown, metadata. The panel is titled by thread — a session with no title of its own is named
from the first real line of its prompt, since a hex id says nothing.

### Trends

Switch between **tokens** and **list rate** for hour, day, week and month charts.
Select a bar to drill down. Select a command or opening request to plot its history.
Repository, model, effort and subagent filters apply to the charts and both tables.

- **By base command** attributes a share of each request’s new tokens to the tools it called.
- **By prompt** groups sessions by the first recorded request, skipping injected instructions
  and environment metadata. The prompt labels all the work in that session. Matching uses the
  first 240 characters after whitespace normalization, ignoring case.

### Usage & cost

Open **Usage & cost** for token and cost reports across Codex, Claude Code and Antigravity. The header selects the
provider. Filter by repository, model or effort and optionally include subagents. **Tokens**
and **Cost** share the filters and chart. Switch between them to compare each provider’s
share of processed tokens with its share of estimated API cost. The old `#cost` link opens
**Usage & cost → Cost**. **Limits** shows the latest local account observations independently of
historical filters. Missing observations appear as unavailable.

**Today** starts at local midnight and **This week** starts on Monday. **Past 24h** shows 24 hourly intervals ending now. The 7, 30 and 90 day choices include today
in the server’s local time zone. **All time** starts at the earliest recorded request.
Hover over the chart or focus it and use the arrow keys to compare providers. Each request
counts on the day it occurred, even if its session began earlier. The session count covers
sessions with usage in the selected window. A session may appear on more than one day.

Use **Model**, **Day**, **Repository**, **Session**, **Prompt** or **Command** to regroup the
same requests. Select a session to open its timeline. Search filters rows only. **Explore in
Trends** carries the provider, repository, model, effort, subagent and unit choices into the
existing drill-down. Trends keeps its own time scale and groups whole sessions by start date
at daily and coarser resolutions.

To find an oversized instruction file, choose **Cost → Session** and sort by **Largest instruction
load**. This ranks sessions by their peak estimated instruction tokens in one request.
**Highest instruction cost** ranks by cumulative estimated dollars across requests, including
repeated reads. The summary separates AGENTS.md and CLAUDE.md and shows how many requests
had observable instruction text.

### Agents

The same spend cut by *who* spent it, so agent types can be compared on efficiency
rather than volume. One row per group — regroup with the toggle: **agent type**
(source · role · model), **role**, **model**, **effort** or **project**.

Per group: sessions, billed tokens and share, tokens per session, commands, tokens
per command, cache hit rate, reasoning share of model output, tool-output share,
truncation rate, and tokens burned re-running identical commands. Rates are shown
only where there is enough of them to mean something.

Expand a row for:

- **What its commands are for** — every base command mapped to a class
  (poll · read · edit · vcs · build · net · agent · other) and stacked into one bar,
  so "reading costs 35% of my tool budget" is legible at a glance
- **Costliest commands** — calls, Δ tokens, output tokens fed back into context,
  truncation count; click any command to open its trend
- **Reading of this agent type** — the numbers in plain language: what it spends on,
  whether the cache is working, clipped output, repeat-run waste, compactions

### Economy

"Where do the tokens go, and what looks wasteful?" — aggregated over all sessions (All time /
30 days / 7 days; subagents included by default).

**What to change** sits above the evidence: findings derived from the same slice, ranked by what
they actually cost. The unit of cost is the *turn*, not the byte — every tool call resends the
context, so removing one poll is worth far more than trimming what a command prints. Findings
therefore report two currencies and never add them together: turns billed at full context price,
and output carried as cached context for the rest of the session.

Some findings come from the *order* commands ran in rather than their totals — unbroken poll
runs, files read again that the session had already opened, and search-then-read pairs that one
ranged read would replace. Aggregates can say a command cost you N tokens; only the sequence can
say 242 of those calls were consecutive.

Remedies are grounded in what this machine actually has. burnboard detects the local toolchain —
an output-filtering proxy if one is installed, MCP server names, subagent definitions, skills and
plugins, and the Bash hooks in `settings.json` — and only suggests what you can act on. It reads
names, never values, since those files hold credentials. No model is involved: every number is
computed from your own history, so nothing is invented.

**Diving deeper** is optional and never automatic. If an assistant CLI is installed, each finding
offers to have one read the actual commands behind it — you choose which (Claude Code or Codex),
which model, and how hard it should think, and nothing runs until you click. The effort levels
are each CLI's own vocabulary (Claude Code takes `--effort`, Codex a `model_reasoning_effort`
override), so the list changes with the runner; leave it on *default effort* to pass no flag.

It gets a small evidence window, not your history: the twenty commands around a poll run, the
distinct invocations that re-read a file.

The model annotates a finding; it never adds one. It inherits that finding's numbers, cannot
reorder the list, and is given no field to put a figure in — so the ranking stays measured. Any
quantity it states anyway that is absent from the evidence it was shown is flagged in the output
as invented. Its answer is boxed, labelled with the runner and model that wrote it, and carries
what the call cost you.

Each completed result can generate a ready-to-copy fix prompt. Prompt generation is local and
deterministic, so it makes no second assistant call: it packages the measured finding, bounded
command evidence, interpretation and candidate changes with implementation and validation
requirements. If the interpretation contains a flagged unsupported figure, that model-authored
section is omitted and the prompt falls back to the measured, rule-based remedies.

With no assistant installed — or with `--no-ai` — there is nothing to click and nothing missing:
findings are the product, not a teaser for one. Detection is re-taken at startup, every few minutes, and
immediately after a runner fails to launch, so removing one heals itself.

Carried-context figures are exact over the calls that have per-command timestamps — normally all
of them, and the coverage is stated inline either way. The per-turn cost is a per-session average,
which understates polls because they cluster late in a session when the context is largest.

- **Headline cards**: total command-output tokens read back into context, results truncated at
  the output limit, polling/waiting round-trips (empty `write_stdin` / `wait` / bare
  `exec_command`) as a count and % of all tool calls, and redundant re-runs of unchanged
  commands.
- **By command**: which base commands feed the most text back to the model — tokens, calls,
  avg per call, truncation count. Big + frequent = the best places to add `| tail`, `--quiet`,
  `rg` instead of `cat`, or request specific JSON fields. **Click a row** for a plain-language
  note on what the command does, its trend over time (drillable and plottable per invocation,
  as above), its actual invocations with per-invocation output size and truncation, and — for
  `write_stdin` / `wait` — the underlying processes being polled.
- **Biggest single outputs**, **repeated commands**, and **poll-dominated sessions** — each a
  click-through to the session, with a one-line note on what it means.

Output text-token counts are estimated (~4 chars/token) by default. With `--local-tokens`,
package-mapped models use offline tokenization; the Economy view reports each method's coverage.
Neither method verifies the live consumer's tokenizer or establishes billing. Model
reasoning is encrypted in the rollout files, so the "why" behind each step isn't available —
only what ran and what came back.

History, Trends, Usage, Agents and Economy share a one-time streaming scan of every session file
(~70s for ~1100 sessions across ~12GB of transcripts; only parses relevant lines), cached to
unencrypted `.cache/rollups/<parser-and-counting-policy-hash>/<session-id-hash>.msgpack`
files and refreshed incrementally after. Only changed sessions are written, with atomic
replacement; failed writes are retried without rescanning unchanged sessions. Corrupt
session files are rescanned independently. The former `.cache/rollups.json` is ignored
and left untouched; the first start after upgrading rebuilds the cache from transcripts.
Binary encoding is not encryption: these files contain local session metadata and command
details, so treat them with the same privacy care as the transcripts. The cache keeps every command's
timestamp, which is what makes sub-day drilling exact over all history — roughly 30MB and 170MB
resident for ~124k commands. Bumping `ROLLUP_VERSION` invalidates it and re-scans once.

## How Burnboard estimates costs

**Calculated list cost** prices individual requests at the standard rates in `lib/pricing.js`,
checked December 23, 2026 against [OpenAI](https://developers.openai.com/api/docs/pricing)
and [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing). Gemini rates were checked
December 26, 2026 against [Google](https://ai.google.dev/gemini-api/docs/pricing). The same rates
apply across history. Plan credits, contracted prices, service tiers and provider-specific
fees can change actual charges. Missing prices or incomplete usage make totals partial.

- **Input** separates fresh tokens, cache writes and cache reads. Claude reports these
  separately. Codex input already includes cached tokens. Burnboard subtracts reads and
  any explicitly reported writes before pricing fresh input. Unspecified write durations
  use the shorter rate. Claude reports five-minute and one-hour writes separately.
  Antigravity input excludes cache reads, and its output includes thinking.
- **Antigravity** costs use the Gemini API's standard paid rates for `gemini-4-carbon`,
  `gemini-4-neon`, `gemini-4-hydrogen` and `gemini-helium`. Other Gemini models stay unpriced,
  including Gemini 3.x, whose published rates are promotional or vary with prompt size. Claude
  models run through Antigravity use the Anthropic rates. Antigravity does not record cache writes.
  Google starts charging for Gemini 4 cache writes on January 12, 2027, so estimates after that date
  will be too low. Antigravity also saves no quota or cost of its own; run `agy usage` for quota.
- **Estimated cache savings** price the same input as entirely fresh and subtract its calculated
  cost, including cache writes. Write premiums can outweigh read discounts. Only priced
  requests contribute. Thinking tokens count within output when a provider reports them
  separately. Other output includes any thinking the provider does not distinguish.
- **Long context** uses the full input size of each request, including cached tokens.
  For supported GPT models, requests above 272,000 input tokens use double the standard
  input rates and 1.5 times the output rate. Haiku 5.5 uses its own threshold of 100,000.
  Reasoning tokens are already included in output.
- **Claude Code estimate** uses the latest saved `cost-state` snapshot per session and
  its per-model amounts when available. This estimate can include additional activity,
  such as auxiliary model calls. Coverage appears alongside the estimate. It stays separate
  from calculated costs. Usage withholds the estimate for partially selected sessions and
  omits multi-day estimates from individual day rows. Snapshot-only models can appear in
  Cost without recorded tokens. Neither estimate establishes actual subscription charges.
- **Instructions** use the Codex instruction block and Claude’s logged file sections
  and successful Read results. Burnboard never opens paths named in a transcript.
  The estimate uses four characters per token by default. With `--local-tokens`, Codex
  instruction blocks use the optional o200k_base encoding when available. Each request
  counts the most recently observed text, capped at its input size. Available cache reads
  are assigned first, with the remainder priced at the average fresh and write rate.
  Claude compaction clears prior file evidence. Missing text, partial reads and actual
  cache placement limit precision. This cost is already part of input, and a dash indicates
  missing evidence.
- **Commands** share the fresh input, writes and output of their request. Shared cache
  reads and requests without tools stay in session totals. Individual tool costs are
  approximate. A call without a matching usage record has no price.

**On a single command, the unit is cost per call.** A total is unreadable on its own — $11.85 is
neither good nor bad. The command panel gives the per-call cost set against the median command in
the same window, which separates the two ways something gets expensive:

| | |
|---|---|
| `python3` | $0.039/call — **2.5× the median every time it runs**; output is 76% of it |
| `write_stdin` | $0.0091/call — **0.6× the median**; its $214 total is volume: 23,377 calls |
| `TaskOutput` | $0.301/call — **20× the median**; cache write is 100% of it |

Three different problems with three different fixes, none of which a total could tell you apart.

## How it works

Each agent gets its own ingestion module under `lib/sources/` (`codex.js`, `claude.js`, `antigravity.js`) that
knows how to find that tool's session files and parse its line schema. All emit the same
normalized record shape, so everything downstream — live snapshots, rollups, trends, economy —
is source-agnostic. Each record keeps its raw `source` and gains a canonical parent `vendor`:
Claude/Anthropic model families roll up to `claude`, while GPT, o-series, Codex and auto-review
models roll up to `codex` and Gemini models to `antigravity`. An Antigravity session always counts as
`antigravity`, even when it runs a Claude model. The source name is the fallback for model-less or future-model records.

- Incremental tail-read: each file is parsed once, then only newly-appended bytes on each tick
  (the active session file is already >10 MB).
- `source` in `session_meta` is polymorphic — a string for main threads, an object with
  `subagent.thread_spawn` for spawned agents; both are handled.
- `codex-auto-review` turns are tracked as a separate flag, not counted as the primary model.
- Codex tool calls are JS snippets (`tools.exec_command({cmd:"…"})`); `extractCmd()` digs out the
  real shell string (string, array, or template-literal form, plus `apply_patch`).
- `lib/accounting.js` joins Claude fragments by message ID, preserves distinct tool calls and
  applies the latest usage once. Within a Claude session family, the main transcript takes
  precedence over copies in subagent files. Siblings are checked in stable file order.
  Codex commands share the next distinct usage record.
  Repeated snapshots of the same cumulative counter are skipped.
- `lib/cmdtally.js` totals all calls, including those outside the 300-call display buffer.
- Rates match exact model IDs and dated snapshots. Bump `ROLLUP_VERSION` when changing
  prices or parsing rules to rebuild saved costs.

### Codex, Claude Code and Antigravity

|  | Codex CLI | Claude Code | Antigravity |
|---|---|---|---|
| Location | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` | `~/.claude/projects/<slug>/<id>.jsonl` | `~/.gemini/<app>/brain/<id>/.system_generated/logs/` |
| Token usage | cumulative counters (`total_token_usage` / `last_token_usage`), reconstructed | self-contained `usage` per assistant turn | per model call; thinking count only in SQLite |
| Tool calls | JS snippets (`tools.exec_command({cmd:"…"})`), unwrapped by `extractCmd()` | structured `tool_use` objects, already parsed | structured `tool_calls`; results are matched by step number |
| Base commands | shell verb from the exec string | tool name (`Read`, `Edit`, …), with `Bash` split into its shell verb | tool name, with `run_command` split into its shell verb |
| Subagents | separate rollout file per subagent, linked by `parent_thread_id` | nested agent transcripts linked to the parent, legacy inline turns folded into the parent | separate transcript, linked by its descriptor, conversation list or first message |
| Compaction | detected (counter resets), marked on the chart | not currently detected | not currently detected |
| Economy signals | full (output tokens, truncation, polling, re-runs) | tool-call counts and token totals; the exec-session polling signals don't apply | tool calls, output size estimates, truncation and re-runs; the polling signals don't apply |
| Account limits | recorded | recorded | not recorded |

## Endpoints

| Route | Purpose |
|---|---|
| `GET /` | UI |
| `GET /events` | SSE stream of the live snapshot |
| `GET /api/history` | lightweight rollup rows for the History table (all sessions) |
| `GET /api/sessions?date=YYYY-MM-DD` | full session summaries for one day |
| `GET /api/session/:uuid` | full timeline + summary |
| `GET /api/cost?group=model\|repo\|session\|prompt\|command&range=all\|30d\|7d&source=&repo=&model=&effort=&subagents=0\|1` | list prices, instruction estimates and Claude snapshots |
| `GET /api/cost?by=request&group=model\|day\|repo\|session\|prompt\|command&range=today\|week\|24h\|7d\|30d\|90d\|all` | Usage by request time, with provider series, token classes, cache savings and the same filters as above |
| `GET /api/trends?period=month\|week\|day\|hourly\|slot&subagents=0\|1&source=codex\|claude\|antigravity&from=&to=` | aggregated rollups (`{building:true}` while first scan runs) |
| `GET /api/command?base=&period=…&from=&to=` | one command's series, samples and poll targets |
| `GET /api/agents?range=all\|30d\|7d&by=agent\|role\|model\|effort\|project` | per-agent-type spend, efficiency rates and command-class mix |
| `GET /api/economy?range=all\|30d\|7d&subagents=0\|1&source=codex\|claude\|antigravity` | token-economy signals from the same rollups |
| `GET /api/advice?range=&subagents=&model=&effort=&source=&repo=` | findings for the same slice as `/api/economy`, plus the detected toolchain |
| `GET /api/deepen?id=<finding>&runner=claude\|codex&model2=&effort2=` | runs the chosen local assistant over one finding's evidence (opt-in; spends your quota; 403 under `--no-ai`) |
| `GET /api/facets` | hierarchical vendor/model groups plus the effort / repo values the filters offer |
| `GET /api/flight/overview?since=&rules=&archive=1` | attention brief, findings (spin first), lanes, overlaps, coverage |
| `GET /api/spin/summary` | spin findings from the last 24 h for the header indicator |
| `GET` / `PUT /api/spin/config` | spin watch settings (loopback only; `PUT` takes JSON and validates it) |
| `GET /api/spin/setup` | spin watch setup status and next steps, the same check `node server.js` prints on start (read-only) |

Every session record carries its raw `source` and canonical `vendor` (`"codex"`, `"claude"` or
`"antigravity"`).
The aggregate endpoints accept an optional `source=` parent/vendor filter; omit it for the
combined view, and an optional `repo=` filter.

`repo=` names a top-level checkout. Sessions run in a git worktree report the worktree directory
rather than the repo, so `<repo>/.codex/worktrees/<branch>` is folded back into `<repo>`, and a
checkout whose sessions never reported a remote is matched to the repo name that sessions from
the same directory *did* report. `GET /api/facets` lists the resulting keys, and the History rows
and live threads carry the same value as `repoKey`.

`from=` / `to=` are epoch milliseconds and scope a request to one clicked bar, which is how the
charts drill down: clicking a month asks for its weeks, a week for its days, a day for its hours.
An hour is as fine as the drill goes — clicking one filters rather than opening a further level.
(`slot`, the 5-minute bucket, still backs the live Hour view.) Sub-day Trends responses set `byRequestTime` and use request timestamps for usage
and command timestamps for tool activity.

## Trademarks

burnboard is an independent, unofficial tool. It is **not affiliated with, endorsed by, or
sponsored by OpenAI, Anthropic or Google**. "OpenAI" and "Codex" are trademarks of OpenAI; "Anthropic"
and "Claude" are trademarks of Anthropic; "Google", "Gemini" and "Google Antigravity" are trademarks
of Google LLC. They are used here only to identify the products this
tool reads data from. The logos shown next to Codex and Claude sessions are the vendors' own marks (OpenAI's
logomark from OpenAI's GitHub avatar; the Claude mark from claude.ai/favicon.svg), embedded
unmodified apart from colour and used the same way — as a label for whose model ran that prompt,
not as any part of burnboard's own branding. The Antigravity symbol is a plain shape drawn for
burnboard, not a Google logo.
