# Overview citations and Discuss production release

The owner approved this release and the focused retest on 14 December 2026. See [the changes, tests and rehearsal](knowledge-v2-phase2-evidence-precision.md) and [the run 3 evidence](knowledge-v2-phase2-acceptance-run-3.md).

## Deployment

- The clean canonical release/studio-go-live checkout matched the fetched tip `da9a59c1eb5d25f4c8d41be46358830969dbebc9`. It included the serving revision `80587a4b`. All 38 additional focused tests passed on the canonical checkout.
- The owned command `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh` ran from 11:46:59 to 11:56:26 EET and exited 0. The build generated 110 pages. The existing protobuf import and Browserslist warnings remained. The separate type check recorded zero diagnostics in changed files and 361 elsewhere.
- Migration `20261219240000` finished. The ledger advanced from 245 to 246 entries with no unfinished migration. All 431 saved citations matched their evidence and quote hashes. The journal and erasure request counts stayed at zero.
- The hosted Studio worker passed readiness. Caddy switched to green on port 3002 and passed the soak. The PM2 report showed the green app, Studio worker, scrape worker and viewing relay online. The script scheduled blue to drain after 900 seconds. No rollback occurred. Android device egress and the WhatsApp Web bridge stayed disabled for the expired canary.
- The guard manifest, canonical build, Estio HTML and version endpoint matched `ZCchNivUe53KUEhCnEzDr`. Health and version returned HTTP 200. Unauthenticated document requests for both Knowledge pages reached HTTP 200 after redirects and showed the expected build. These checks do not establish signed-in behavior.
- Mac free space measured 34,478,329,856 bytes at start, 32,723,988,480 at the lowest sampled point and 35,328,131,072 at post-release inventory. The applied floor was 10 decimal GB. No additional cache qualified for routine cleanup.

## Mac and test handoff

The only recent paired Mac was on Substo. Companion 76 reported setup 14 applied, Source Assistant 1, Ask AI 2, synthesis 1 and E5 ready. A background source check returned the same collection failure as earlier checks. Its message indicates an automatic retry. No manual replay ran.

After all running and queued jobs, pending commands and embedding leases cleared, the release owner restarted the existing LaunchAgent. Companion 77 reported a healthy heartbeat, processing on, setup 14 applied, Source Assistant 1, Ask AI 2, synthesis 2 and local E5 ready. The active index had 100 vectors. The Location recorded no paid reservations or cost through this check.

Version 66 temporarily excluded Claude. The effective Knowledge route admitted only device Codex. The original order must be restored after the focused test if the saved settings still match the audit. The read-only Harbour Library snapshot returned version 2 with two children and five claim lines. Run 4 checks the refreshed claims and citations, the distinction between proposal evidence and approved policy, and the historical citation. No additional deletion is authorized.
