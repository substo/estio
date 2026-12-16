# Knowledge settings and Library unlink

The local merge retains parents `1cc370b6` and `7815b4a8`. Subject settings retain the named heading, Form styles and Accepted sources anchor. Estio and Substo share the general Knowledge settings page. Location admins can edit review rules. Members and impersonating sessions have read-only access.

The reader fixture includes a previously revoked video destination, a legacy import row and an enabled subject registration. The Library and Accepted sources omit that destination, and the subject source count excludes it. Unlink keeps the Library item, saved Knowledge and citations. A fresh picker confirmation can link the video again. Replays of the old confirmation or an old Unlink dialog cannot restore or revoke the new link. Admins can still relink detached non-video items from the collapsed list below Accepted sources.

Video takeaways use the selected saved text, including the full saved transcript when selected. The old page said it excluded summary and slide text. [Later inspection of the saved inputs](knowledge-v2-video-takeaway-progress.md) confirmed that a transcript can include slide text. The summary is separate. Takeaways stay on the Library item. Add to Knowledge compares saved transcript and slide text with shared Knowledge.

## Verification

- 97 focused tests passed. Strict TypeScript passed for 37 changed entries and their imports.
- Chrome checked the Library, Subject settings and general settings components at 1280 × 800 and 360 × 667. It covered keyboard use, focus return, stale previews, retry and allowance renewal, picker confirmation, retained results, takeaway evidence choices, admin editing and member access. The subject layout fixture also passed at its six widths and restored repeated citation focus on desktop and phone.
- Disposable PostgreSQL 17 applied migration `20261219284000_knowledge_library_unlink` in one transaction on the preceding schema. The upgrade fixture preserved an earlier subject detachment. SQL and reader checks covered the old revoked link, cancelled queued and leased jobs, saved citations, permissions, replay and fresh confirmation. The cluster used 16 MB of shared buffers and synthetic data. Live provider flags were off.
- The migration needs a table lock to add the confirmation column. The backfill can stop on a busy comparison lock. The transaction then leaves the old schema and data in place. The browser fixtures use stubbed commands. Full build, signed-in acceptance and release gates remain with the coordinator.

## Release gates

The combined merge `19c04ff2` passed the full disposable Studio routing suite on PostgreSQL 17.10 and pgvector. All SQL assertions and 146 tests across 20 runs passed. The live test flags were disabled.

The production rehearsal ran migration `20261219284000_knowledge_library_unlink` in a bounded rollback transaction against the schema at `ad69484e`. It took 970 ms. Existing import fields matched inside the rehearsal. Revocation and registration checks passed. A fresh connection verified matching schema, privileges, migration ledger, 102 Knowledge tables and 366 exact saved citations. The rehearsal did not apply a permanent production change.

The clean production build generated 108 pages, including `/settings/knowledge`. Task build `Yo3KeO4bUrorMuXc9_r9A` retained the existing protobufjs warning. Free space reached a low of 15,371,788,288 bytes and ended at 20,107,935,744 bytes. Clearing its idle compiler cache released 3,670,396,928 bytes. The code at `ebfe8da2` also includes the subsequent Support, My connections and SSO release `b589fad6`. The six SSO policy tests passed. No Knowledge or migration inputs changed in that merge.

## Shared controls

The second clean build at `d48cdc9f` generated 108 pages. The task build ID was `d3Bq0f7PM9EShsXu-TYQk`. Shared free space measured 23,034,949,632 bytes before the build, 20,099,575,808 at the low point and 21,685,469,184 at exit. The idle task compiler cache released 3,753,484,288 bytes. Both builds retained their output. The earlier preparation reclaimed 1,023,807,488 bytes from 17 obsolete standalone previews. Lossless compression saved 777,449,472 allocated bytes across the four approved idle test copies. File verification passed. Logs and unclean copies stayed untouched.

Merge `6394d2b7` retained the shared Form controls from `fa998663`. The migration and Knowledge runtime files matched the rehearsed merge. The desktop and phone browser fixtures passed after the merge. The initial render command omitted the module mocks and JSX configuration. With the test configuration restored, the new button attributes exposed a check that expected class first. The markup confirmed that Keep was disabled and Skip remained available. The revised test checks the disabled attribute independently of ordering.

All 101 focused checks passed with the repository JSX test configuration and module mocks. The browser checks ran separately. No live confirmation, retry, relink or approval ran for these checks.

## Release coordination

The owner approved `a4244145`. The fast-forward from `fa998663` and the clean canonical revision matched the fetched branch. At 10:00 UTC, the paired Mac reported Companion 100, E5 and both admission checks. No embedding or job lease was active. Three queued repository jobs had outdated watch tokens. No video job was queued or running. The shorter video had one revoked destination and no active one. The longer test had one active destination.

The deployment started at 10:00 UTC. During the initial load wait, another release advanced the canonical checkout to `94780d8b`. This merge retained the approved commit as a parent. It included two additional platform migrations. The owned script selected the newer checkout after the wait. I stopped my run during the second wait before the build, upload, migration or traffic switch. It exited 143 and ran its lease cleanup. Free space measured 23,109,431,296 bytes immediately before invocation and 16,488,005,632 at its lowest sampled point during the wait. The serving manifest, version and public HTML still matched `fa998663` on blue with build `jmtgB7qG2j9W9AT_BqqFt`. Health and the required web and worker processes passed. The other release process retained responsibility for its own rollout.

## Signed-in release checks

The shared rollout delivered `94780d8b` on green. Its second parent is `a4244145`. The Knowledge screens, Library screens and Mac implementation match the approved candidate. The canonical checkout was clean. At 10:56 UTC and again after the device update, canonical BUILD_ID, the serving manifest, the version endpoint and the public HTML all returned `igPzZtktk-A1Me84t7EU4`. Public health, the active web slot, the Studio worker and the scrape worker passed. The ledger had 286 finished migrations and zero unresolved migrations. The deployed unlink migration matched the local checksum. No second Knowledge deployment was needed.

The first browser used a separate profile with no sign-in. I closed it and used the signed-in desktop preview. Read-only checks passed on five Substo pages.

| Page | Observed |
|---|---|
| Library → short video → Knowledge | “No Knowledge destinations linked.” The old stopped comparison was absent. Add to Knowledge was available. Video takeaways described the saved transcript, the excluded summary and slides, and the Library destination. |
| Subject settings | The breadcrumb and heading named the subject. Accepted sources omitted the video, the inactive row and its former Relink action. The general settings link pointed to `/settings/knowledge`. |
| Knowledge home | Knowledge settings linked to `/settings/knowledge`. |
| Settings menu | Knowledge linked to the same general page. |
| Settings → Knowledge | The page named the current brand and explained the scope of shared review. Research models, search indexing and Mac permissions linked to AI settings. It explained where to manage each subject. |

The short recording had one revoked destination, zero active destinations and no active job. The longer recording retained one active destination and no active job. I did not relink either video, retry learning, change shared settings, approve a proposal or remove accepted facts. The signed-in checks covered the displayed state. Mutations and phone layouts used disposable fixtures.

## Companion 101

The Location count included three queued repository checks. All three had obsolete watch tokens. The device claim requires a matching token. None had a lease or any attempts. The pre-restart check found zero active jobs, zero claimable queued jobs and zero leased embeddings. I did not clear the queue. The idle Mac restarted at 10:59:18 UTC using its existing pairing. The first new heartbeat lacked the encoder. At 11:00 UTC Companion 101 reported Setup 14, enabled processing, E5 and both CLI admissions. Both editions reported zero paid holds and zero recent settlements. Estio had no paired Mac. The three stale checks remained in the queue. The aggregate queue count can therefore overstate actionable work.

Post-release inventory reported 19,100,041,216 bytes free after cache preflight. The two merged implementation checkouts were marked for retirement. The main checkout stays active. The separate conversation change `eaa42baa` remains local and was excluded from this deployment. This release checks the device startup. It does not establish real model usage for a new comparison on the unlinked video.
