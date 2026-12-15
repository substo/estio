# Companion 87 scheduled conversation recovery

The candidate uses the device and schedule contract from deployed revision `685b760960796c88817a83d7fe0e62129d34289f`. It keeps the 96,000-token, 300-second lease and zero paid allowance. The broker measures serialized UTF-8 bytes for admission. The native CLI's reported token usage still controls publication. The schema blob and migration tree match the deployed revision.

## Synthetic comparison

- The disposable replay used the real hosted watch handler, device queue, Unix-socket MCP broker and PostgreSQL. The native CLI was simulated. The fixture used 23 initial turns, eight user turns and 24,951 UTF-8 bytes. The largest turn was 2,659 bytes.
- The Companion 86 broker completed all 37 reads in the recorded order. It had 7,787 context bytes left after the reads and refused the first proposal replay before dispatch. The watch position stayed at the prior checkpoint.
- Companion 87 preserves exact evidence and compacts repeated outline names and receipt fields. It charges proposal arguments and reserves room for writes and coverage. If a batch exceeds its allowance, the next scheduled check halves the whole-exchange limit. The limit widens only after the server returns an advanced position. An unchanged single exchange that exceeds the limit stops before a new provider attempt. The private Mac record holds a collection ID, counts and hashes.
- The same synthetic backlog first stopped during a late read. The existing due-watch function resumed from the saved position with 12, then six, then three turns under added search and proposal load. Successful checks covered 3, 6, 12, 7 and 5 turns in order. The denser comparisons ran 27 searches and retried substantial proposal requests. All 33 turns reached the broker. Four proposals entered Ask first review with exact quotes. The final ten turns were covered, and an unchanged check created no comparison.
- Controls covered ordinary Automatic admission, protected facts, stale revisions, revoked access, an oversized exchange and reported native usage above 96,000 tokens. The replay recorded zero paid usage. Failed attempts left the saved position unchanged.

## Rollout

An idle Companion 87 can use the current hosted release and existing pairing. The watch can resume on its normal schedule. Failed checks still use the server's backoff. Successful partial checks use the server's existing continuation. The fixture advanced its disposable clock for these checks. Live readiness, model decisions, duration and acceptance remain unverified.

Only the release owner deploys from the clean, freshly fetched canonical release checkout. The command is `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh`. A server deployment is optional for this repair. Keep the active task checkout.

## Release verification

- PostgreSQL 17.10 and pgvector 0.8.0 passed all 134 routing tests and the SQL assertions on the final code. All 52 focused tests, strict changed-file TypeScript, both standalone starts and the release diff check passed.
- The release review found no remaining defect in cursor advancement, scoped evidence, approval or metering. The hosted watch and device paths match the deployed contract. Prisma's migration tree is `051e31485baddc327f43604527d1091d429473f3` and the schema blob is `faebd4de41e4f1586bb1a96be3250dded0b2fd42` on both revisions.
- One clean `npm run build` on `efd191a78c395f2200938f0b16c3d6ab60a45232` generated 110 static pages in 5 minutes 10 seconds. Its build ID is `DpXjMGq9JMNRsxrosZPDS`. It used public release settings and an isolated database placeholder. Next reported warnings during compilation and skipped its built-in type validation. The separate strict check passed. The release evidence commit changes this Markdown file only.
- Both sampled paths had 25,208,676,352 free bytes before the build, a minimum of 16,991,633,408 bytes and 19,138,482,176 bytes after the build. The floor was 10,000,000,000 bytes. The next comparable build needs a fresh check against the 22,884,901,888-byte startup threshold.
- The previous preview `N3xSh89jgvwfT4Kyw34x5` remains in `/private/tmp/estio-companion87.jRfEtr/previous-companion86-next`. The build ID, manifest SHA-256 and file identities matched before and after staging. No protected cache was cleared. No live job, provider call, restart or deployment ran.
