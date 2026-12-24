# Two-workstation pilot

Use this mode for a single owner with **two mutually trusted machines**. Both machines receive a copy of the approved records for both stations. Anyone who can access either local dashboard can see the combined reports. There is no multi-user identity or tenant isolation. Keep the dashboard on loopback. Use local-only mode on shared machines.

## Data and accounting

The pilot shares all available historical usage. Only Sonde and Burnboard get names. Other repositories appear together as **Other**. The mapping uses the existing local repository resolver and exact matches for those two names and their sondeinc remotes. This is a display policy. A directory name by itself cannot establish repository ownership.

The wire format contains opaque session and request fingerprints, UTC milliseconds, provider, normalized model and effort, repository category, subagent flag, input and output classes, reasoning subset, cache write duration counts and numeric estimates for AGENTS.md and CLAUDE.md. These records can reveal activity patterns. The SQLite file is unencrypted. Protect the state directory and backups.

Neither workstation sends raw transcripts, user or branch names, prompts, paths, commands, outputs, credentials, saved cost estimates or account quota windows. Session, command, prompt and Trends drill-downs remain local. Shared reports use the local rate table and local time zone. Keep both installations on the same release and time zone when comparing daily figures. Unknown models appear as unpriced.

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

Start from the checkout on each device. If another instance is already serving the same port, restart that instance with the pilot option. The initial scan can take several minutes.

```sh
node server.js --pilot "$HOME/.local/state/burnboard/pilot" --port 4317
```

Open [combined Usage](http://localhost:4317/#usage?scope=team) and select Workstation. Shared views include subagents by default. For reconciliation use All time with subagents on, compare each station to its local view, then check the combined totals and duplicates. Refresh after the next exchange. The UI also refreshes every minute while visible. A stale or missing station makes the report incomplete.

## Read-only MCP

The optional stdio server uses the local aggregate endpoints. Install its dependencies separately. The normal dashboard does not require the SDK.

```sh
npm ci --prefix scripts/team-mcp --ignore-scripts
node scripts/team-mcp/server.mjs
```

Register that command and its absolute script path with the MCP client. Set BURNBOARD_PORT if the dashboard uses a port other than 4317. Only grant access to trusted clients. Tools are collector_status, usage_summary and cost_breakdown. The latter two default to the last 30 calendar days with subagents included. A client can request grouping by station, repo, model or day. The server has no write or raw session tools.

## Operations and limitations

- The pilot retries every minute. A single transfer is limited to 64 MiB before and after compression. A larger backfill requires chunking in a future release. Check service logs and the last scan times.
- Before certificate expiry, generate a replacement pair in a fresh protected directory on that machine, verify and exchange the new public certificate, update the files and restart both instances. Repeat if the listening IP changes. No automatic renewal is configured.
- To disable sharing, stop both pilot processes and restart without `--pilot`. Disable the MCP entry in the client. To revoke a device, remove its peer.pem while stopped. The currently running listener retains its trust configuration until stopped.
- To remove shared history, stop both instances and remove the pilot SQLite files and any journal or WAL sidecars **on both machines**, including backups as appropriate. Remove pilot keys if retiring the pair. The local transcripts and normal Burnboard cache are independent. Re-enrollment can backfill the same history again.
