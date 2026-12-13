# Knowledge v2 Phase 2 production release

On 13 December 2026 the single A–F deployment ran from 20:28 to 20:40 EET. See the [integration tests](knowledge-v2-phase2-integration.md) and [acceptance plan](../knowledge-v2-phase2-plan.md).

## Release checks

- The clean canonical checkout matched the fetched release/studio-go-live tip at `deccb648cf3d50a1a3a1000226a15797c110c428`. It included the previous live revision `59418892`. The owned command `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh` exited 0.
- The build generated 110 pages. Next skipped type validation as configured. The separate integration check reported 361 diagnostics outside changed files and none in changed files. Build warnings included the existing dependency import and stale Browserslist data.
- The ledger grew from 225 to 244. All 19 new migrations finished. No migration remained unfinished. All 420 snapshots matched their evidence quotes and SHA-256 digests. Both the journal installation and erasure request counts were zero. Production erasure stays disabled. No R2 retention change was made.
- The incoming web process and hosted Studio worker passed readiness. Caddy switched to green on port 3002 and passed the 20-second soak. The script reported the scrape worker and viewing relay ready. Its final PM2 table showed these processes, Studio and green online. It saved the process list and scheduled the previous blue slot to drain after 900 seconds. No rollback occurred. The expired canary kept Android device egress and the WhatsApp Web bridge disabled.
- The guard manifest matched the checkout and local build `ots3nLzxy_XKTLxKNjBzV`. Estio health and version returned 200. Estio HTML and version matched the build. With document request headers, both editions redirected unauthenticated Knowledge requests to a 200 response. Substo HTML matched the build. Requests without document headers returned 404 on protected pages. These checks do not verify signed-in screens.
- Local free space measured 35,057,664,000 bytes at start, 31,980,208,128 bytes at the lowest sampled point and 35,122,429,952 bytes at post-release inventory. The applied companion floor was 10 decimal GB. The post-release cache plan found no additional eligible cache. Protected checkouts stayed in place.

## Paired Mac

The sole recent paired Mac belongs to Substo. Companion 74 reported setup 13 applied, Source Assistant 1, processing on and no local block. Two transient 502 heartbeat failures occurred during deployment. A healthy heartbeat returned before restart. The authenticated Source Assistant screen remains unverified on both editions. No second paired Estio Mac was available.

After the release passed, the owner-approved restart used the existing LaunchAgent. The idle check found zero queued or running jobs, outstanding device commands or embedding leases. Companion 75 reported Ask AI answer version 2. The pinned E5 files passed the companion hash check. The existing Location route already allowed only local E5.

The device command validated the existing setup with E5 added, checked the paired owner and expected version 13, and saved version 14. The Mac acknowledged it and reported `e5-onnx-cpu-v1`, Source Assistant 1 and a ready Codex subscription. All other setup values and the pairing stayed unchanged.

By 20:44 EET generation `c8b969ac` was active. A read-only join checked current Statement revisions, passage numbers, input hashes and the active generation. All 56 eligible Statements and 94 passages had matching 384-dimensional vectors. Zero vectors were missing or outside the unit-norm tolerance of 0.001. The queue reported 94 completed, zero leased and zero waiting. The Location recorded zero Studio AI usage rows, reservations or cost from deployment start through this check.

The live paraphrase, correction, citation and signed-in review checks remain part of 2.10. A complete index alone cannot establish answer quality.
