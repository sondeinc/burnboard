# Should Burnboard share live threads?

**Recommendation** — Offer an optional team view of thread activity. Keep
prompts, commands, responses, titles, paths, branches, quota details and raw
transcripts on the originating computer. This is a design proposal. Today
Live activity is local and team sharing covers usage reports.

## Cost of forwarding the current feed

The local dashboard sends a complete snapshot every two seconds while a
browser is watching. Each thread touched in the last 15 minutes can include
600 token samples, 150 recent commands, message excerpts and its ancestry.
Most of that data repeats on each update.

A local sample of 15 consecutive updates with eight recent threads averaged
643,121 bytes per update. Gzipping each update separately averaged 156,895
bytes. Only sizes and counts were retained. These are workload examples,
not limits. For one sender and one viewer, 1,800 updates per hour gives
about **1.16 GB/hour** uncompressed or **282 MB/hour** with gzip. Recording
eight hours of the compressed snapshots would consume about **2.26 GB per
station per day**, before indexes and backups. Ten equally busy stations
would send a hub about 2.82 GB/hour compressed. Five viewers subscribed to
all ten would add 14.1 GB/hour of hub outbound traffic.

## A smaller first version

- Give each workstation a separate opt-in for live presence. Send a short-lived
  opaque thread ID, provider, approved repository category, running/idle state,
  last activity time and token and tool counts. Validate an explicit field list.
  Keep free text and stable local session IDs out of the protocol. Timing and
  activity can still be sensitive.
- Batch changed rows every five seconds over a persistent authenticated
  connection. Send an initial snapshot on connect, periodic heartbeats and
  explicit removal events. Cap message size and thread count. Coalesce updates
  for slow viewers. Skip replay and backfill. A separate connection avoids
  repeating the usage manifest, TLS handshake and tunnel setup on every tick.
- On the hub, apply current workstation and repository permissions before
  sending any row, including the first snapshot. Recheck subscriptions when
  access changes. For peers, require both trusted machines to opt in. Clear
  entries on disconnect, opt-out or revocation and expire silent senders after
  a short timeout such as 30 seconds.
- Hold only the latest rows in memory. Keep the existing minute-by-minute
  accounting separate. Local dashboards can show the age of the last update
  and link to details only on the originating workstation.

Allowing **2 KB per station every five seconds** for eight compact rows
yields 1.44 MB/hour per station, or 14.4 MB/hour inbound and 72 MB/hour
outbound for ten stations and five subscribed viewers. Latest rows for ten
stations would occupy about 20 KB serialized with zero history on disk.
Actual heap, sockets, encryption, tunnel framing and heartbeats add overhead.
This is a target to test, using decimal units throughout.

Pilot with two consenting machines. Measure transmitted bytes, update latency,
memory and reconnect behavior over a full workday. Verify that unauthorized
viewers get no rows, revocation clears open views and stopping sharing closes
the stream. Decide whether the extra visibility is useful before adding
retention or broadening the fields.
