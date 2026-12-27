# Share Burnboard over the Internet

Use this setup for teammates on different networks. One computer stays online
as the hub. The owner needs a domain with active Cloudflare DNS. Teammates
need only Burnboard and a private invitation.

```text
LAN   Spoke A ───┐
      Spoke B ───┼─── Private hub
      Spoke C ───┘

WAN   Spoke A ───┐
      Spoke B ───┼─── Cloudflare ─── Tunnel ─── Team hub
      Spoke C ───┘
```

Each workstation is a spoke. The hub stores shared usage and controls access
to reports. On a private network, [connect directly to the hub](hub.md).
Two trusted computers can also [pair without a hub](team-pilot.md).

Open **Teams** to compare setups. Select **Sharing setup** if already connected.
The circled **i** buttons explain each choice. Press Escape to dismiss a tip.

## Already running a LAN hub?

On the hub computer, open [Teams](http://localhost:4317/#teams) in the
existing admin dashboard and select **Cloudflare Tunnel**. You can also
choose **Sharing setup → Team hub via Cloudflare → Configure Cloudflare Tunnel**.
Keep sharing enabled. Skip the new hub setup and go to [Connector](#configure-the-tunnel).
The wizard reuses your enrollment and keeps direct LAN connections working.

For a dedicated hub on Linux or macOS, run the hub and dashboard under the
same OS account with the same home directory. Both need the updated software.
The dashboard must connect directly to this hub as an admin. A private Unix
socket carries the controls. Remote workstations cannot manage the tunnel.

## Before starting a new hub

- Use the same Burnboard version, Node 24 or newer and OpenSSL on each machine.
  Run the commands below in Bash from the Burnboard directory.
- Choosing **Host a hub** also enrolls this computer as **hub-admin** and collects
  its usage. Joining a workstation starts sharing its available history.
  Check the transcript roots first. Only Sonde and Burnboard are named, with
  other repositories grouped as Other. Prompts, paths, commands and provider
  credentials stay local. See [shared fields and roles](hub.md#what-is-shared).
- Use private state directories outside the checkout. Run one sharing mode per dashboard.
- Keep the dashboard and hub on loopback. Anyone who can use the local
  dashboard has that device's permissions. Protect the OS account and backups.

Install dependencies on each machine.

```bash
npm ci
```

## 1. Start a new hub

Run this on the computer that will stay online.

```bash
node server.js
```

Open [Teams](http://localhost:4317/#teams) on that computer, select
**Host a hub**, then **Cloudflare Tunnel**. Only the local hub operator sees these controls.

### Configure the tunnel

1. **Connector** — Install cloudflared. On Linux x64 and ARM64 the wizard
   downloads a [pinned release](https://github.com/cloudflare/cloudflared/releases/tag/2026.12.2)
   and checks its SHA-256 digest. Elsewhere, install cloudflared 2025.4.0 or
   later on the service's PATH and choose **Check again**. If the wizard
   finds a supported version it advances to **Route**.
2. **Route** — For a new dedicated tunnel, select **Create a tunnel and DNS
   record**. This uses a temporary API token. Choose **Connect an existing
   dedicated tunnel** if you already have a tunnel or prefer to create
   one yourself in Cloudflare. That method uses the tunnel's connector token.
3. **Verify** — Test the public connection. Wait for **Verified** before
   inviting anyone. This checks the path through Cloudflare and the identity
   of this hub. A running process alone cannot confirm either.

### Create a new tunnel and DNS record

Use a dedicated subdomain such as **burnboard** under **example.com**.

1. Open [Cloudflare API tokens](https://dash.cloudflare.com/?to=/:account/settings/profile/api-tokens).
   Choose **Create token**, name it **Burnboard setup** and select
   **Start from scratch** under **Policies**.
2. Choose **Start with an Account policy**. Under **Edit Account policy**,
   keep **Include** and change **All accounts** to the account that owns
   your domain.
3. Search for `cloudflared`. Under **Cloudflare One / Zero Trust**, check
   **Edit** on **Cloudflare One Connector: cloudflared**. Leave
   **Cloudflare One Connector Monitoring: cloudflared** unchecked.
4. Below the account permissions, choose **+ Add new policy → Add new Zone policy**.
   Keep **Include** and select only the parent domain, for example
   **example.com** for **burnboard.example.com**.
5. In the Zone policy, search for **DNS** and check **Edit** on the **DNS**
   row. Then search for **Zone** and check **Read** on the **Zone** row.
   DNS Edit allows changes to every record in the selected zone.
6. Set a short **Token expiration** and choose **Continue to summary**.
   Check that only the intended account and zone are included. The summary
   may show **Write** for **Edit**. Look for **Cloudflare One Connector:
   cloudflared Write** on the account and **DNS Write** and **Zone Read** on
   the zone. See Cloudflare’s [permission reference](https://developers.cloudflare.com/fundamentals/api/reference/permissions/).
7. Choose **Create token**. Copy the token while it is visible. Cloudflare
   shows it once. Paste it in **Cloudflare API token** on the hub and select
   **Create tunnel and DNS**.

Burnboard checks for a name conflict, creates a
remotely managed tunnel and adds a proxied CNAME. Existing records are kept.
The API token is used only during setup. Revoke it after verifying the connection.

### Connect an existing dedicated tunnel

Use only a tunnel you control. A tunnel administrator can change which local
services the connector reaches. In Cloudflare, configure a published hostname
with path `^/burnboard/v1$` and service `http://127.0.0.1:44320`. Return 404
for unmatched traffic. Never point it at the dashboard (4317) or the private
hub listener (44319).

1. Open [Cloudflare Tunnels](https://dash.cloudflare.com/?to=/:account/tunnels)
   in the account that owns the tunnel. Under **Networking → Tunnels**,
   select your remotely managed Burnboard tunnel. To create one manually,
   select **Create Tunnel**, choose **Cloudflared** if asked, name it
   **Burnboard** and confirm with **Create Tunnel**.
2. On **Overview**, locate **Tunnel token** and select **Copy**.
   See [Cloudflare's tunnel token guide](https://developers.cloudflare.com/tunnel/reference/tunnel-tokens/).
3. Enter the public hostname in Burnboard. Paste just the connector token
   (usually starting with `eyJ`) into **Tunnel token**. Omit any install
   command. If Cloudflare is waiting for the connector, copy just the token
   from the displayed command. Select **Connect tunnel** in Burnboard.
4. Once connected, return to Cloudflare and select **Continue** if prompted.
   If the route is missing, choose **Routes → Add route → Published application**.
   Enter the subdomain and domain for your hostname, path `^/burnboard/v1$`
   and service `http://127.0.0.1:44320`. If the protocol has a separate
   field, choose **HTTP** and enter `127.0.0.1:44320` for the address.
   Select **Add route**. See [Cloudflare's setup guide](https://developers.cloudflare.com/tunnel/get-started/).
5. In Burnboard, select **Test connection** and wait for verification.

Anyone with the connector token can run the tunnel. Share only Burnboard
invitations with teammates.

Both methods store the connector token in the private hub directory as
`connector.token` with owner-only permissions. Keep this file private.
Burnboard runs the connector itself. Avoid installing a second service
for the same tunnel.

## 2. Connect a workstation

The hub stays connected locally. Once the tunnel is verified, **Teams**
shows **WAN ready** and its hostname. Each workstation chooses its own route.
You can use LAN and WAN at the same time.

### Already connected over LAN

On the workstation you want to move, while it can still reach the LAN hub,
open **Teams → Switch to WAN**. Confirm the hostname. Burnboard checks the
same hub and workstation identity over the tunnel before saving the route.
Your enrollment, team assignments and history stay in place. No invitation
or Cloudflare credentials are needed.

The network map shows that workstation under **Cloudflare Tunnel** on the
next refresh. To return to your original connection, rejoin the private
network and choose **Teams → Switch back to LAN**. This works even when the
tunnel is offline. If either check fails, Burnboard keeps the previous route.

### New workstation

On the hub, select **Teams → Invite via WAN**, enter a short alias and
choose a role. Start with **Member** for read-only reports. Check that the code
says **Internet** and shows the intended hostname. Send it privately to the
owner. Each code works once and expires after 2 hours. Codes made before
verification keep their direct address. Reissue them for Internet use.

On each invited workstation, start Burnboard normally.

```bash
node server.js
```

Open [Teams → Join WAN with code](http://localhost:4317/#teams). Paste the
Burnboard invitation starting with `bb2.` and confirm the hostname with the
administrator. Keep Cloudflare credentials private to the hub.
Select **Join WAN and share usage**.
Burnboard remembers the enrollment. After turning sharing off, choose **Reconnect to hub**.

While connected over WAN, **Join WAN with code** is disabled. Hover over it
or focus it with the keyboard to check your teams. Choose **Turn off sharing**
to disconnect while keeping your enrollment. If available, **Switch back to
LAN** keeps you on the same hub using the private network. Either action
enables **Join WAN with code** again.

If this computer already has an enrollment, a new invitation creates a separate
workstation identity. Confirm only if you want to share your available history
under the new alias. Only one identity syncs at a time. Choose **Teams →
Switch saved workstation** to return to the previous one. To see another
team on the same hub, ask an admin to add your existing alias to that team.

Back on the hub, refresh **Teams** and create or edit a team. Select the
workstations and repository groups it can see. Members and managers see
shared reports only after assignment. Check freshness on both machines and
compare **Usage & cost → Shared usage**. Reports use the hub's time zone.

## Connection and recovery

- **Startup** — Run the same hub command under your service manager with
  absolute paths, a fixed working directory and time zone. An enabled connector
  starts with the hub. Keep the same user and dashboard port on each machine.
- **Hostname lookup fails** — When connecting to the public hub, Burnboard
  retries temporary DNS errors up to three times before sending any data.
  This covers verification, enrollment, sync and reports. If the hostname
  still fails to resolve, check the DNS record, wait a minute and try again.
  A failed lookup leaves the invitation unused until it expires.
- **Other connection failures** — Check the connector token, route and
  [outbound connectivity](https://developers.cloudflare.com/tunnel/get-started/)
  on port 7844 from the hub. The workstations and the hub test need outbound
  HTTPS and [WebSockets](https://developers.cloudflare.com/network/websockets/)
  on port 443. Interactive browser challenges on this route prevent sync.
  Opening the hostname in a browser should not show a dashboard. The relay
  accepts only the sync protocol. Burnboard runs its own authenticated TLS
  connection inside the WebSocket. Cloudflare can observe connection metadata.
- **Setup interrupted** — Check Cloudflare for a partially created tunnel or
  DNS record before retrying. The wizard attempts to remove only resources it
  created during that attempt.
- **Pause** stops the local connector. Remote uploads and shared reports wait.
  **Resume** restarts it. Test again before sending new invitations.
- **Forget locally** is available after pausing. It removes the local connection
  and connector token. Remove the DNS record and tunnel separately in Cloudflare
  when retiring them. Changing the hostname requires enrolling remote devices
  again. See [migration and rollback](hub.md#migration-and-rollback).
- **Lost device** — Revoke the workstation in Teams. Pausing the connector
  leaves device permissions intact. See [hub administration](hub.md) for
  certificate renewal and recovery.
