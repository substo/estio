# Remember one Library video concept

Tracker 4.18 adds **Remember in Knowledge** to a saved concept or method. Search for an existing subject or topic and open the preview. The preview shows the selected concept, its ordered steps, conditions and exact speech or on-screen evidence. Confirm to send one proposal to the destination's **Review**. An owner or admin can use Keep or Skip. History supports Undo after Keep.

Studio checks the active Location, current membership, Library source, ready synthesis and destination at confirmation. Keep checks the same saved material again. A new preview of identical material can refresh a pending proposal after a replacement read. Repeated submissions reuse the proposal and its decision. Keep preserves the saved wording and attaches the original quote anchors. Privacy erasure follows both pending proposals and kept citations from the Library source.

The Remember command creates no source link, paste, subscription, model job or approved Statement. The existing whole-video destination action remains available.

## Disposable checks

- PostgreSQL 17.10 with pgvector 0.8.0 applied migration `20261219289000` on a fresh synthetic schema. The Remember fixture replayed the extraction and synthesis device commands with scripted Codex results. It checked nonconsecutive speech, on-screen text, a UTF-8 quote range, nine evidence references on one concept, and a long qualification.
- The fixture checked the service-role command, same-request and new-request repeats, replay after Keep or Skip, and recovery after an identical new read. It checked a changed destination, wrong Location and app, private and restricted videos, revoked membership, a substituted concept and changed transcript evidence.
- Keep reopened three exact quotes with source identity, timestamps and fingerprints. Bin and Restore preserved the kept quote. Skip and Undo used existing Review commands. Erasure removed the pending proposal text, quote anchors, citation snapshots and command receipts.
- The whole-video destination and Library video extraction SQL fixtures also passed on the candidate schema. The earlier Phase 2 review fixture could not claim a job when run directly on the final schema. The baseline schema at `bfd2d763` had the same result. The routing runner normally runs that fixture before later device migrations.
- The focused Node and Chromium run passed 22 tests. The browser fixtures covered 320 × 640, 360 × 700 and 1280 × 850 for Remember. They checked empty search, keyboard focus, Escape, focus return, preview, same-request retry and the exact Review link. Scoped strict TypeScript and Git diff checks passed.

The browser fixture mocks the server action responses. The SQL fixture runs the real database commands. Signed-in release checks and integration remain with the coordinator.

## Test entry points

- [Remember SQL fixture](../../studio/tests/video-remember-assertions.sql)
- [Remember browser fixture](../../studio/tests/video-remember-browser.test.ts)
- [Routing runner](../../scripts/test-studio-ai-routing.sh)
