# Burnboard release notes

## Unreleased · Shared team hub

The optional [team hub](hub.md) lets workstations contribute usage to a single
private service. Administrators can invite and revoke devices, assign roles and
manage teams centrally. Managers can set budgets for their teams. Members can
compare authorized usage in the dashboard and through read-only MCP tools.

**Teams** shows how workstations reach a private hub over the LAN or connect
through Cloudflare over the Internet. Direct pairing has separate instructions
for two trusted computers. The [Cloudflare Tunnel wizard](cloudflare.md) helps a hub
owner set up and test remote access. Teammates can join from the dashboard
with a single-use invitation. The wizard shows which Cloudflare permissions to
select and how they appear on the token review screen. Burnboard automatically
retries temporary DNS failures when connecting to a public hub.

Local-only dashboards and existing two-workstation pilots keep their current
settings. Follow the [migration guide](hub.md#migration-and-rollback) to switch.

## December 23, 2026 · Live monitoring and team spending

### See which threads need attention

Open **Live activity** to see what’s running on this workstation. **Spin watch**
now sits above the live threads and shows the highest-priority unacknowledged
flag from the past 24 hours, why the thread was flagged and its current status.
Select the flag to review the evidence.

The [attention brief](../README.md#attention-brief) starts collapsed. Its counts
stay visible, and you can expand it for all findings and rule settings. Checking
a spin alert leaves your saved brief interval intact.

### Review usage over time

Open **Usage & cost** to compare tokens and estimated API costs for Codex and
Claude Code. Use **Today** for activity since local midnight, **This week** for
activity since Monday, or **Past 24h** for a rolling hourly view.

### Compare teams and plan spending

With the [two-workstation pilot](team-pilot.md) enabled, you can now do three things.

- **Compare usage.** In **Usage & cost → Compare teams**, add up to eight lines
  for teams, workstations or repository groups. A request can appear on multiple
  lines if groups overlap. The combined total counts it once.
- **Follow a comparison across reports.** Keep your selections and date range
  as you switch between History, Trends, Agents and Economy. From Live activity,
  choose **Resume comparison in Usage** to pick up where you left off.
- **Plan for the next 30 days.** In **Teams**, see projected spend based on the
  last seven complete days, even without a budget. Set an optional rolling
  30-day budget to get in-app warnings when a team approaches its limit,
  is projected to cross it or has reached it.

[Spending projections](team-pilot.md#projected-spend-and-budget-alerts) use
estimated API prices. Actual invoices may differ. Alerts never stop an agent.
Prompts, paths and command text stay on the originating workstation.
