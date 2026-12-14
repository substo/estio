# Phase 2 acceptance fixes in production

On 14 December 2026 the owner authorized deployment, the idle Mac update and another Harbour Library acceptance run. The temporary Location order excluded Claude. Version 64 retained the existing Codex and Location ChatGPT entries. The Knowledge agent admitted only device Codex. The restoration check compares the entire saved document and version against the audit.

## Web and database

- The clean canonical release/studio-go-live checkout matched the fetched tip `80587a4b7de6c6fef90c2c45ff711acde905260a`. It included the serving revision `deccb648`. See [the implementation checks](knowledge-v2-phase2-acceptance-fixes.md). All 27 additional focused tests passed in the canonical checkout.
- The owned command `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh` ran from 10:01 to 10:13 EET and exited 0. The build generated 110 pages. It reported the existing protobuf import and Browserslist warnings. Next skipped type validation as configured. The separate check reported no diagnostics in changed files and 361 elsewhere.
- Migration `20261219239000` finished. The ledger grew from 244 to 245 entries with none unfinished. All 427 saved quotes and hashes matched their evidence. There were zero journal installations and zero erasure requests.
- The hosted Studio worker passed readiness. Caddy switched to blue on port 3001. The soak passed. The deployment script recorded the blue process, hosted Studio and scrape workers and viewing relay online. It scheduled green to drain after 900 seconds. No rollback occurred. Android device egress remained disabled for the expired canary.
- The release manifest, canonical build, Estio HTML and version endpoint all matched `SH0nFO-9GivECF1ouoWBL`. Health and version returned HTTP 200. Unauthenticated document requests for both Knowledge pages reached HTTP 200 with the new build after redirects. Signed-in screens remain unverified.
- The Mac had 35,785,416,704 bytes free at start, 32,226,914,304 at the lowest sampled point and 33,769,852,928 at post-deploy inventory. The applied floor was 10 decimal GB.

## Companion and routing

The only recent paired Mac was on Substo. Companion 75 reported setup 14 applied, Source Assistant 1, answer contract 2, synthesis 1 and active E5 with 99 indexed vectors. The first scheduler batch recorded five offers. The Mac was busy at cutover. The release owner deferred the restart while it processed the jobs.

The first ten offers covered topics outside Harbour Library. Nine text jobs succeeded. One stopped with `text_execution_uncertain`. No manual replay ran. A separate watch collection failed with the same retry message recorded three times before deployment in the past day. No paid usage or reservations appeared in the Location during deployment and Mac verification.

The release owner verified zero active or queued jobs, pending device commands and leased embedding work before restarting the existing LaunchAgent. At 10:18 EET companion 76 reported a healthy heartbeat, processing on, setup 14 applied, Source Assistant 1, answer contract 2, synthesis 1 and E5 ready. The Knowledge route admitted Codex only. Signed-in Source Assistant readiness remains unverified on both editions. No second paired Mac was available.

Harbour Library run 3 uses the existing subject, two originals and the saved citation from [run 2](knowledge-v2-phase2-acceptance-run-2.md). Deployment health and scheduler activity do not establish acceptance.
