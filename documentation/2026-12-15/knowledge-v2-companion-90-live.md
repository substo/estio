# Companion 90 and scheduled comparison acceptance

15 December 2026, Cyprus time. The owner approved Companion 90 and future verified Mac-only Knowledge fixes while idle. The [release checks](knowledge-v2-companion-90-release.md) cover the scripted model, early refusal, device contract and full build.

## Mac update

The release branch advanced from `e9727d40` to `e87eb26b632d2dc789737228349f88d27c9d50f9` in one fast-forward. The verified build commit was `96fe219f`. The final commit added only documentation. The clean canonical checkout moved to the verified remote tip. A second run of 23 focused tests and both standalone startup tests passed there.

The checks before the checkout update and restart found one pairing, zero running or queued jobs, zero watch or embedding leases and no paid holds. No deployment process was active. At 15:03:04 the existing LaunchAgent restarted. A fresh heartbeat reported Companion 90. The next heartbeat at 15:03:21 reported local E5, Setup 14 applied and 16 handlers. Codex and Claude passed startup admission. Estio remained unpaired.

The existing Location order puts Codex first and permits Claude fallback. Startup checks were the only authorized Claude use for this update. No change was made to the Location order. No new Knowledge job, usage row, paid hold or settlement appeared during verification. Admission alone does not establish which provider a later scheduled job will use.

## Hosted service

Green continued to serve `e9727d40`. The manifest, health, version endpoint, Estio HTML and canonical hosted build matched `T0Pgel_T4n3O9llm_PqBR`. The hosted worker, scraper and viewing relay stayed online. The previous blue process had drained. The Mac-only update did not deploy the hosted app, apply migrations or run a schedule sweep. The shared disk inventory reported 23,868,493,824 free bytes after restart.

## Scheduled import

The [prior failure](knowledge-v2-companion-89-live.md#scheduled-comparison-on-companion-88) left the source position unchanged. The one-exchange limit persisted. The watch remained opted in with Ask first. At 15:04 the baseline was four collections including retries, zero completed comparisons, zero applied changes and zero pending proposals from these attempts. None of the 33 original turns had a completed comparison.

The next eligible check is 16 December at 01:15:54 Cyprus time (15 December at 23:15:54 UTC). The single read-only verification remains enabled for 01:32 Cyprus time. The scheduler owns the retry. Check provider and observed usage, exact quote access, successful continuations in order, cursor continuity, no repeated successful positions and no paid spend. Keep a partial result distinct from complete coverage. Preserve Ask first. Do not retry manually.

The [combined acceptance record](../2026-12-14/knowledge-v2-release-acceptance.md) tracks signed-in, physical recovery, channel, project and multi-day tests separately. Production privacy erasure remains off by owner decision.
