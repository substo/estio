# Library owner choices and routing evidence

20 December 2026. Local task `t3/route-saved-note-associations` started at reviewed base `7fdcfda58a419ef135bbe4bed8bd47de3331ba0d`.

## Server contract

Call [readRoutingAssociationEvidence](../../lib/build/routing-association.ts) with the original owner request, issued administrator, pinned session and exact saved event ID. The only caller is an [offline test](../../lib/build/routing-association.db.test.ts). No API, UI, inbox, queue or delivery uses this result.

- [Library history](../../lib/build/review-note-history.ts) checks the Estio owner and original author. The [work reader](../2026-12-19-dearbuild/routing-work-evidence.md) supplies its transaction and scoped event to the selection callback.
- The callback takes the highest revision for that project and event **before** checking the author, edition or feature. It checks the direct predecessor. It never searches earlier rows for a usable target. It reads no journal prose. A missing row or an explicit removal withholds the result.
- The saved feature revision must still match a permanent, confirmed Studio feature. A shared feature uses the note's concrete Estio edition. The current inventory head, Library page, source revision and directed containment evidence must match the saved selection. A newer scan head requires fresh review even if the file did not change.
- The association revision identifies the classification. The feature revision identifies the reviewed subject. The explicit disposition is `idea`, `request` or `unknown` for undecided. The text of a goal, correction or intended outcome proves nothing about the destination.
- Only an observed work snapshot can return evidence. Coverage stays incomplete. Outcome stays unclear. Discussion matches, delivery and worker readiness remain unknown. Destination support and planning permission still need verification. The result omits the original receipt.
- Discard prior results on `null` or `BuildForbidden`. Neither means there is no work. Keep all values private to the authorized server operation.

## Transaction limits

One repeatable-read snapshot covers the note, journal, graph, discussions and jobs. The callback tries the shared form of the existing Build advisory lock. An active ledger writer causes the reader to withhold the result immediately. After acquisition, participating writers wait through commit. The reader also takes share locks on the selected page, edge, feature and inventory control. History checks account and membership versions, origin, edition and session again before commit. It rechecks the session after commit.

The transaction snapshot starts before the callback acquires the lock. A writer can commit in that interval. A direct append outside the Build lock can also escape the snapshot. A session change invisible to the request can escape detection. Never cache this result as a current decision or reuse it after a wait. Reauthorize and compare the latest revision inside any future operation that acts on a choice.

The [immutable journal](../2026-12-19-dearbuild/review-note-association-storage.md) must come from an authorized writer. Its digest binds the original comparison. This reader checks the version and shape of that digest and rechecks the selected link. It cannot reconstruct the original comparison or certify unselected candidates. The owner service must verify the complete comparison and consent at save time. Restore checks must verify the full history separately.

## Next handoff

Connect the authorized owner writer after its separate review. Keep the shared Build lock contract. Verify the original receipt and recover one inbox entry per project and event. Check complete work coverage, purpose, destination ownership, worker readiness and planning policy independently. Reconcile any earlier possible delivery before using a corrected choice. Keep delivery disabled.

## Local checks

Run `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck zsh -f` with a fresh script. Follow [combined checks](../2026-12-19-dearbuild/combined-checks.md) through the legacy client export. Archive the staged tree with `git archive "$(git write-tree)"`. Use a private home inside the temporary archive. This checkout had no dependency link. The script read dependencies from the canonical checkout and copied both Prisma packages into the archive. Keep the path guards, dummy URLs and exit cleanup. Before generation, require the exact legacy output and no output override in the current schema.

```zsh
echo '{"extends":"./tsconfig.json","include":["lib/build/routing-*.ts","lib/build/review-note-association-storage*.ts","lib/build/review-note-features*.ts","lib/build/review-note-history*.ts","lib/build/subject-discussions*.ts","lib/build/briefing-work*.ts","lib/build/test-postgres.ts","lib/build/access.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{routing-association.db,routing-work-evidence.db,routing-preview,review-note-association-storage.db,review-note-history.db,review-note-features.db,review-note-storage.db,subject-briefing.db,conversations,library-history,product-identity,product-identity-contract}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
grep -q '^# fail 0$' result.log
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

Code tree `bb548442f3efadf3931492eaf27dd80d13c660f3` passed **106 tests with zero skips**, strict targeted TypeScript 5.9.3 and Git whitespace checks. Node 26.6.0 used private Prisma 6.19.2 clients and disposable PostgreSQL 17.10 clusters on Unix sockets.

- The fixture simulated request and session context. It used the real storage functions, candidate reader and two confirmed features on one scanned Library page. Revision 1 selected Import video. Revision 2 selected Search saved sources and returned only its Estio discussion and linked proposal. Revision 3 removed the choice. Retrying revision 2 left the note unfiled. Revision 4 selected Search again with an undecided disposition.
- A competing ledger writer withheld the old selection. A feature update during a row lock wait caused denial. A separate direct job update became visible on the next read. Session replacement, membership revocation and administrator demotion during waits prevented disclosure.
- Repeated reads preserved nine tables. Changed or reversed links, duplicate pages, stale subjects and broken work references withheld the result. A separate unconstrained copy simulated damaged journal rows and foreign project collisions. The original journal stayed immutable.
- The adapter recorded zero fetch calls. These checks exclude live access, shared data, providers, T3 calls, worker execution, full builds and deployment.
