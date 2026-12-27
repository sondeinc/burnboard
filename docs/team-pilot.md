# Two-workstation pilot

Use this mode for a single owner with **two mutually trusted machines**. Both machines receive a copy of the approved records for both stations. Anyone who can access either local dashboard can see the combined reports. There is no multi-user identity or tenant isolation. Keep the dashboard on loopback. Use local-only mode on shared machines.

## Data and accounting

The pilot shares all available historical usage. Only Sonde and Burnboard get names. Other repositories appear together as **Other**. The mapping uses the existing local repository resolver and exact matches for those two names and their sondeinc remotes. This is a display policy. A directory name by itself cannot establish repository ownership.

The wire format contains opaque session and request fingerprints, UTC milliseconds, provider, normalized model and effort, repository category, subagent flag, input and output classes, reasoning subset, cache write duration counts and numeric estimates for AGENTS.md and CLAUDE.md. These records can reveal activity patterns. The SQLite file is unencrypted. Protect the state directory and backups.

Neither workstation sends raw transcripts, user or branch names, prompts, paths, commands, outputs, credentials, saved cost estimates or account quota windows. Session, command, prompt and Trends drill-downs remain local. Shared reports use the local rate table and local time zone. Keep both installations on the same release and time zone when comparing daily figures. Unknown models appear as unpriced.

A release without Antigravity support rejects any transfer that contains it. Each side therefore names the sources it accepts in an HTTP header. A peer that sends no such header receives no Antigravity sessions, and any Gemini model recorded by another agent is sent as `unknown`. Everything else keeps syncing. The withheld sessions are sent once the peer is updated. Do not return a station to an older release after it has stored Antigravity usage. That release cannot open the stored records.

Every minute the connecting station requests changed records and sends its own changes over mutually authenticated HTTPS. Each side supplies a manifest of the revisions it already holds. Each received snapshot replaces the corresponding station's previous data in one transaction. Retries resend only missing revisions. An offline station's last successful snapshot remains visible, with a warning after three minutes. The next successful exchange reconciles changes, including removal of sessions no longer present on disk. Keep transcript directories mounted while collecting. A missing directory can look like a deletion.

Across machines, Claude messages use a digest of the provider message ID when available. Codex and messages without an ID use the provider, session, timestamp and position among requests with that timestamp. Copies with changed identities or timestamps may evade detection. The longest session copy wins conflicting observations, with the station name breaking ties. Requests unique to the shorter copy are retained under the same session. Workstation rows reflect that ownership. The duplicate count covers all history before filtering.

## Set up

Use Node 24 or later with built-in SQLite, OpenSSL, and the same checkout on both devices. Install the root dependencies with `npm ci`. Use an unused port on a private IPv4 interface reachable from the other device. Only the sync process listens there. Keep all private keys and state outside the checkout.

On **each** machine, create a fresh directory and a unique certificate. Replace the example name and IP with those of that device. Do not reuse a populated state directory for a different pair.

```sh
umask 077
D="$HOME/.local/state/burnboard/pilot"
mkdir -p "$D"
chmod 700 "$D"
NAME=station-b
IP=192.168.1.42
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 180 \
  -subj "/CN=$NAME" -addext "subjectAltName=DNS:$NAME,IP:$IP" \
  -addext "basicConstraints=critical,CA:FALSE" -addext "extendedKeyUsage=serverAuth,clientAuth" \
  -keyout "$D/key.pem" -out "$D/cert.pem"
openssl x509 -in "$D/cert.pem" -noout -fingerprint -sha256
```

Exchange only the **public** cert.pem files using a trusted channel. Store the other machine's certificate as peer.pem in the same directory. Compare its SHA-256 fingerprint with the one obtained directly from the other machine. Keep key.pem mode 600 and never copy it.

Save the following as config.json in the listening machine's state directory. Use short, distinct, lowercase aliases with letters, digits and hyphens. Reserve the name `team` for the combined dashboard.

```json
{"local":"station-b","peer":"station-a","role":"listen","host":"192.168.1.42","port":44317}
```

On the connecting machine use the listener's IP and port, reverse the aliases and select connect.

```json
{"local":"station-a","peer":"station-b","role":"connect","host":"192.168.1.42","port":44317}
```

On each device, start Burnboard normally if needed.

```sh
node server.js
```

Open **Teams** and select **Enable peer sharing** on both computers. If another
mode is running, select **Turn off sharing** first. Each dashboard remembers
your choice. The initial scan can take several minutes.

Open [combined Usage](http://localhost:4317/#usage?scope=team) and select Workstation. Shared views include subagents by default. For reconciliation use All time with subagents on, compare each station to its local view, then check the combined totals and duplicates. Refresh after the next exchange. The UI also refreshes every minute while visible. A stale or missing station makes the report incomplete.

## Compare shared usage

Open **Usage & cost → Compare teams**. Check any mix of up to eight teams, members and repository groups. **Compare all** replaces the lines with one category. Use **Edit lines** to check or uncheck lines. **Manage teams** sits beside the scope selector. Expand the sync status to see workstation timestamps and excluded duplicates. Members are workstations. Projects use the three shared repository categories. To compare custom sets of repositories, save each set as a reporting team.

The combined chart is the default. **Split by member** places each member on a separate row with the same time and value scales. For team or repository comparisons this is called **Split by line**. **Stack by model** fills each line with the models contributing to its total. Colors match across rows. Hover or use the arrow keys on a chart to inspect each interval. Both controls work independently. Model bands require a hub that returns model totals per interval.

- For a team’s own members or repositories, use **Compare members** or **Compare repos** on its row in **Teams**. To compare across teams, choose **Both workstations** as the scope. The scope and filters apply to every line.
- Switch **Cost** or **Tokens** to change the report units. The chart also offers requests, fresh input, cache reads and writes, output and instruction tokens. Hover or focus a legend entry to isolate a line. Use the arrow keys on the chart to inspect individual buckets.
- Each selection gets its own column in the breakdown. When selections overlap, a request can contribute to several lines. The large total, chart tooltip total and combined breakdown count it once.

**Live activity** always shows local threads. Its **Compare teams in Usage** shortcut opens **Usage & cost** with hourly requests per workstation over the past day. Use **Resume comparison in Usage** to get back to your selected lines after checking the live feed.

Choose **Compare teams** in History, Trends, Agents or Economy to open a shared report with a starting view for that page. History groups by date, Trends by repository, and Agents by provider. Economy starts with cache reads. Switching between reporting tabs keeps the selected lines and date range. **Back to local** restores the private view. Investigation, Worktrees, local transcript details and account limits stay on the workstation.

## Teams console

Open [Teams](http://localhost:4317/#teams) on the workstation you use for administration. Choose **Sharing setup** to compare pairing with a [private LAN hub](hub.md) or [Internet hub](cloudflare.md). Anyone who can use that local dashboard can manage its reporting teams. A team is a saved selection of existing workstation and repository labels. It grants no permissions and provides no separation between users.

1. Select **New team**, give it a unique name and choose one or both workstations. Select at least one of **Sonde**, **Burnboard** or **Other**. **Other** always includes all unnamed repositories.
2. Optionally set a USD budget. The dashboard shows the last 30 local calendar days including today, all providers and subagents. Choose a warning threshold from 1% to 99% (default 80%). Indicators turn amber at the threshold or a projected crossing and red when spending reaches the budget. They use estimated list prices. Unpriced requests make the estimate a lower bound. No usage is blocked.
3. Open a team name to inspect the matching scope in **Usage**. Each daily bar represents token volume within its own row. Combined totals deduplicate before applying scopes. A request can appear in two overlapping teams but contributes once to the combined figure.
4. Choose **Edit** to change membership, rename or delete a team. Changes apply to historical reports immediately. Deleting a team keeps the underlying usage records. Refresh if another tab saved changes first.

Settings and the last 20 changes, including deleted team names, stay in the local pilot SQLite database. They do not travel to the peer or MCP. Each dashboard can hold up to 50 reporting teams. Use one workstation as the source of your reporting definitions. Membership changes never change which records are collected or sent.

The console refreshes every minute while visible. Check the last scan and receipt times, three-minute freshness warnings, excluded duplicate count and certificate dates. Certificate warnings start 30 days before expiry. The connecting workstation also has **Sync now** to exchange the latest complete snapshots and **Pause sync** to stop exchanges until resumed. A pause survives restarting that service. Both machines continue collecting locally. Resume to reconcile the pending changes. Pausing does not revoke trust or delete history. For enrollment, retirement or renewal use the setup and operations instructions in this guide.

### Projected spend and budget alerts

The **Next 30 days** estimate works without a budget. It multiplies the average daily list cost of the last seven complete local calendar days by 30. Quiet days count toward the average. Today counts toward current spend but stays out of that average. Switch the team chart between daily spend and tokens to inspect recent activity.

A team needs evidence of activity on or before the first day of that week and at least one priced request during the week. Missing history, no activity, a fully unpriced week or a stale assigned workstation suppresses the projection. Partial projections use only priced requests. These are estimates of usage at API rates. They do not predict invoices, quota resets or subscription charges.

Set a rolling USD budget in **Edit** to enable in-app alerts. The Teams badge counts affected teams once each. Each team shows the most urgent applicable alert.

- **Budget reached** means estimated spending over the last 30 days including today has reached the budget. This alert and the warning threshold still apply to known spending if a forecast is unavailable.
- **Projected crossing** shows when the rolling total could first reach the budget. For each of the next 30 days, the calculation removes the oldest day's cost and adds one day at the seven-day pace. It holds today's spend at its current amount.
- **Threshold reached** means the team passed its warning percentage without a projected crossing.

Alerts update while the dashboard is visible and clear when the condition ends. They stay local. Burnboard sends no email or external notification. Use the alert's team link to review the underlying Usage report. Clear the budget to disable alerts and keep the projection.

## Read-only MCP

The optional stdio server uses the local aggregate endpoints. Install its dependencies separately. The normal dashboard does not require the SDK.

```sh
npm ci --prefix scripts/team-mcp --ignore-scripts
node scripts/team-mcp/server.mjs
```

Register that command and its absolute script path with the MCP client. Set BURNBOARD_PORT if the dashboard uses a port other than 4317. Only grant access to trusted clients. Tools are collector_status, usage_summary and cost_breakdown. The latter two default to the last 30 calendar days with subagents included. A client can request grouping by station, repo, model or day. The server has no write or raw session tools.

## Operations and limitations

- The pilot retries every minute. A single transfer is limited to 64 MiB before and after compression. A larger backfill requires chunking in a future release. Check service logs and the last scan times.
- Before certificate expiry, generate a replacement pair in a fresh protected directory on that machine, verify and exchange the new public certificate, turn off sharing, update the files and enable peer sharing again. Repeat if the listening IP changes. No automatic renewal is configured.
- To disable sharing, select **Teams → Turn off sharing** on both computers. Disable the MCP entry in the client. To revoke a device, remove its peer.pem while stopped. The currently running listener retains its trust configuration until stopped.
- To remove shared history, stop both instances and remove the pilot SQLite files and any journal or WAL sidecars **on both machines**, including backups as appropriate. Remove pilot keys if retiring the pair. The local transcripts and normal Burnboard cache are independent. Re-enrollment can backfill the same history again.
