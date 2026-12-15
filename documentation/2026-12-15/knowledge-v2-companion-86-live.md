# Knowledge v2 on Companion 86

15 December 2026, Cyprus time. The owner authorized the idle restart, release `685b760960796c88817a83d7fe0e62129d34289f` and scheduled import check. See the [integration tests](knowledge-v2-companion-86-statement-release.md) and [previous live comparison](knowledge-v2-companion-85-live.md).

## Production release

The canonical `release/studio-go-live` checkout was clean and matched the fetched tip. Both standalone starts and five comparison tests passed again. Before the restart the paired Mac had zero queued jobs, active jobs, embedding leases or paid holds. The existing LaunchAgent restarted at 10:52. The fresh Substo heartbeat reported Companion 86, Setup 14, Codex admission, E5 and the authorized conversation checkout. Estio had no paired computer.

The guarded `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh` started at 10:53. The backup check found a clean checkout. Next generated 110 pages. Prisma applied only `20261219269000`. The hosted worker passed all 11 checks on the third probe. Green passed the web check and a 20-second soak after the Caddy switch. The script scheduled a 900-second drain for blue. The schedule sweep returned HTTP 200. The script exited 0 at 11:04 without rollback.

The serving manifest, canonical build, Estio version endpoint, Estio home and Substo sign-in HTML matched `JEwFKxtH6j_gSM8dRqYuH`. Estio health succeeded. A signed-out Substo document request to Knowledge returned 307 to same-origin sign-in. A request without document headers returned 404. PM2 reported green, the hosted worker, scraper and viewing relay online. The worker heartbeat matched the release and included all 12 required handlers.

A fresh connection found 277 ledger entries, zero pending or unfinished migrations and 31 matching rollout checksums. All 431 exact citations matched their evidence and quote hashes. Privacy erasure stayed disabled. No public Knowledge versions existed.

The shared volume had 24,313,298,944 bytes free on the first six-second sample. The minimum was 21,736,595,456 bytes. The applied floor was 10 decimal GB. The post-release inventory reported 24,315,637,760 bytes. The build repeated existing webpack and browser-data warnings. The dependency audit reported 66 issues, including 37 high and three critical. No dependency update ran.

## Independent synthetic check

I used the [Orchard input export](../knowledge-v2-eval/README.md) to classify 20 synthetic cases. The three tasks used separate shuffled sequences. I classified each before scoring and computed UTF-8 positions from each unique quote. The scorer matched all 20 release states, 20 support judgments, 20 duplicate judgments and 20 positions. It found zero missed duplicates and zero false merges. This evaluates the reference cases with an independent reader. The live agent did not make these decisions. All 20 production acceptance decisions remain unknown.
