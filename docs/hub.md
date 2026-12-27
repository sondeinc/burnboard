# Burnboard team hub

Use one private hub for a small organization. Each developer runs Burnboard on
their workstation. The local dashboard shows private activity alongside shared
reports fetched from the hub. You can host the hub without installing a coding
agent or giving it access to any transcript directory.

```text
Workstation A ───┐
Workstation B ───┼── outbound HTTPS ──► Private hub
Workstation C ───┘                       Usage snapshots, teams and budgets
     ▲                                  │
     └────── authorized reports ────────┘
```

**Trust boundary.** Each enrolled workstation represents one trusted user.
Anyone able to use its loopback dashboard or read its private key can exercise
its role. Keep the dashboard on loopback and protect the OS account. Run a
separate hub and state directory per organization. There is no SSO, per-browser
login or tenant partition within a hub. Keep the direct listener private.
For Internet access use the [Cloudflare Tunnel wizard](cloudflare.md).
On Linux and macOS, an admin dashboard connected directly to the dedicated
hub under the same OS account can open **Teams → Cloudflare Tunnel**.
Keep the existing hub, enrollment and LAN connections.

## What is shared

Starting a spoke uploads all available history from its configured transcript
roots. The hub receives the [allowlisted usage records](team-pilot.md#data-and-accounting)
with the same three repository labels, **Sonde**, **Burnboard** and **Other**.
Prompts, commands, paths, account limits and provider credentials stay local.
Workstation aliases, request times and usage patterns are sensitive. Use aliases
that can be shown to teammates.

The hub stores one current snapshot per workstation in SQLite. Every minute a
spoke asks which of its revisions the hub holds and uploads changes with a
complete manifest. The hub validates and replaces the snapshot atomically.
Removing a transcript from the scanned roots removes its usage on the next
complete sync. **Keep the roots mounted.** While disconnected, the spoke
continues local collection and retains its latest snapshot. Shared reports
require the hub. Other users can see the last received data with a stale warning
after three minutes.

| Role | Reports | Changes |
| --- | --- | --- |
| Member | Assigned teams, their workstation breakdowns, forecasts and alerts | None |
| Manager | Same as member | Budget and warning threshold for assigned teams |
| Admin | All workstations and repository categories, including unassigned usage | Teams, membership, budgets, invitations, roles and revocation |

Membership grants access to the selected repositories **across all workstations
in that team**, including historical data. For example, joining a Sonde team
with A and a Burnboard team with B grants no access to A’s Burnboard usage
through those assignments. The hub applies these rules before computing
totals, comparisons, filters and duplicate counts. A copied request counts
once within the visible data. Attribution can differ if viewers have different
sets of visible copies. Reports use the hub’s calendar and API rate table.
See [how estimates and alerts work](team-pilot.md#projected-spend-and-budget-alerts).

## Start the hub

Use Node 24 or newer, OpenSSL and the same Burnboard revision on the hub and
spokes. Run the examples from the repository root in Bash. Replace the example
address with the hub’s stable private IPv4 address. Allow the selected TCP
port only from the intended workstations. Use 127.0.0.1 for a single-host trial.

```bash
npm ci
HUB="$HOME/.local/state/burnboard/hub"
node scripts/hub.js init "$HUB" 192.168.1.42 44319
TZ=America/Los_Angeles node scripts/hub.js serve "$HUB"
```

Initialize once in an empty directory. Keep the hub process running. Use the
same TZ on every restart. The listener serves only the hub API. For persistent
operation, run the serve command under a service manager with a fixed working
directory, absolute Node and state paths, that TZ and restart on failure.

## Enroll the first administrator

In a second terminal on the hub, issue the first invitation. The workstation
alias can contain lowercase letters, digits and hyphens, with a letter or
digit first. Use up to 40 characters. The name `team` is reserved.
The **Invite workstation** form converts uppercase letters to lowercase
and spaces to hyphens. For example, `Alex WSL - laptop` becomes
`alex-wsl-laptop`. The alias can differ from the computer's hostname.

```bash
node scripts/hub.js invite "$HOME/.local/state/burnboard/hub" studio admin
```

Deliver the output privately. It includes the hub address, public certificate
and a single-use secret valid for 2 hours. Only accept invitations from a
verified administrator. The invitation establishes which hub receives your
workstation’s data. Never include it in a ticket, URL or command argument.

Start Burnboard normally on the workstation.

```bash
node server.js
```

Check the transcript roots. Open **Teams → Join a team**, paste the invitation,
verify the destination and select **Join and share usage**. Enrollment creates
a local key in the private spoke directory. Uploads start immediately. Future
starts remember this choice. To reconnect after turning off sharing, choose
**Reconnect to hub**.

## Add the rest of the team

1. Open [Teams](http://localhost:4317/#teams) on the admin workstation. Select
   **Invite workstation**, assign an alias and role, then copy the invitation.
   You can cancel pending invitations. Reissuing one invalidates the previous code.
2. Have each owner run the workstation enrollment and startup steps. A hub host
   that also contributes usage needs its own spoke in a separate directory.
3. Refresh **Teams**. Choose **New team**, explicitly select workstations and
   repository categories, and optionally set a rolling 30-day budget. Unassigned
   members and managers can upload but have no shared reports until added.
4. Open **Usage & cost → Shared usage** or select a team. **Compare teams**
   overlays up to eight teams, workstations or repository groups. Verify a
   member can see only the intended scope. **Sync now** uploads this device’s
   latest collected snapshot. Check scan and receipt times for every station.

## Check your sharing setup

Open **Teams → Sharing setup** to see the hub and the spokes you can access.
The hub machine can also upload its own usage. In that case it appears twice,
once as the hub and once as a spoke labeled **On hub machine**. **This
workstation** marks the dashboard you are using. Admins see the hub's short
hostname. Other users see a visible host alias or the connection destination.
Admin, manager and member are permissions, independent of which machine runs the hub.

The map shows the last observed route for each spoke. Cloudflare spokes share
a tunnel branch. After the hub restarts, **Route pending** clears when the
spoke next checks in. **Fresh** and **Stale** describe usage data, not a
continuous network connection. Revoked workstations remain in the history
but disappear from the map.

## Read-only MCP

Start the spoke first. Install and register the [local stdio server](team-pilot.md#read-only-mcp).
It uses the same hub permissions as the workstation. The hub connection adds
`reporting_teams` for discovering visible team IDs. Pass one as `team` to
`usage_summary` or `cost_breakdown`. Use `collector_status` for freshness and
duplicates. There are no MCP tools to invite devices, edit budgets or fetch
transcripts. Restart the MCP client if the hub was offline at discovery time.

## Migration and rollback

Keep the existing [pair pilot](team-pilot.md) directories intact. Select
**Teams → Turn off sharing** on each machine, then join the hub by invitation.
Keep existing root, port and privacy options. Each station backfills from its
own logs. The old peer mirror is never forwarded.

Recreate the chosen reporting teams once on the hub. Pilot filters were private
and now require an explicit membership decision. Confirm all-time totals with
subagents included, compare individual workstations and review duplicate counts.
To roll back, turn off sharing and choose **Enable peer sharing** on both
computers. Stop the hub if unused. Switching modes does not erase previously shared records.

### Antigravity and older releases

Update the hub before its spokes. A hub on a release without Antigravity support
rejects any upload that contains it, so spokes leave those sessions out until the
hub is updated and keep sending everything else. Do not move a hub back to an
older release once it has stored Antigravity usage. That release cannot open the
stored records. An older spoke can join an updated hub without changes.

## Operations

- The hub and spokes use TLS 1.3. Enrollment accepts a new self-signed client
  certificate with a valid invitation. Further requests require a trusted
  client certificate and an active matching fingerprint. Private keys remain
  on their originating machines. Protect state directories with mode 0700.
  SQLite files are unencrypted. Protect backups and any journal files too.
- Change roles or revoke a workstation in **Teams**. Revocation stops further
  access and uploads, including after restart. Already displayed or exported
  reports cannot be recalled. Historical usage and team assignments remain.
  Remove a retired device from teams to stop stale warnings for those teams.
- Certificates last one year. To replace a device, revoke it, issue a fresh
  invitation for the same alias and join from a new state directory. Only reuse
  an alias for the same owner. Its assignments persist and the new scan will
  replace the old snapshot. You need another admin or the hub operator to
  revoke your own device. The operator can also recover lost admin access by
  inviting a new administrator from the hub terminal.
- To rotate the hub identity, initialize a new private directory with the
  desired address. Stop the old hub, back it up, copy the closed hub database
  and any sidecars into the new directory, then serve from there. Revoke and
  re-enroll each workstation using the operator commands and new invitations.
- This is a single-process SQLite deployment. Run one listener per database.
  Each station supports up to 100,000 session revisions and each transfer up
  to 64 MiB before and after compression. Reports run in memory. The console
  shows the latest 20 changes. There is no automated retention policy. Agree
  on retention and review permissions before onboarding additional users.

For operator revocation, substitute the intended workstation alias.

```bash
node scripts/hub.js revoke "$HOME/.local/state/burnboard/hub" studio
```
