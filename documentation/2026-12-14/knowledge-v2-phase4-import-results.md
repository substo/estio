# Knowledge Phase 4 import results and destinations

The Library and subject Review use the same current part scope. Direct imports use their saved body and slide job IDs. Channel imports use the current watch binding, approved video and part version. Each result joins the exact job receipt, Location, record and subject. A confirmation counts once. An exact repeated confirmation is reported separately. Undo leaves the change in History and removes it from accepted results. A skipped part can show its saved reasons.

The existing bell delivers direct and channel results. It checks access and current decisions when quiet hours end. It skips replaced or removed results and does not report a reused direct part twice. A saved bell click checks the current result again. Existing setup and failure notices retain their Library destinations.

A speech citation carries its saved Statement, revision and evidence IDs to the existing Library page. The current transcript must match both the saved transcription ID and source fingerprint. The saved code-point offset selects the exact line when several lines share a second. If the capture changed, the page displays the saved quote, position and version with a warning. A removed original does not open. Search timestamps and saved slide links retain their routes.

## Checks

- The routing suite passed on disposable PostgreSQL 17.10 and pgvector 0.8.0. All live evaluation flags were off. The 79 focused tests, changed-module type check and diff whitespace check passed.
- The [4.1 Library fixture](../../studio/tests/knowledge-phase4-source-assertions.sql) checks body and delayed OCR, Ask first, Keep, Undo, replacement, repeated Skip, a saved same-second passage and legacy effects.
- The [4.3 channel fixture](../../studio/tests/knowledge-phase4-external-sources-assertions.sql) checks independent corroboration, one notice per completed part, repeat discovery, a late video, another subject, grant revocation and Location isolation.
- The [rendered and navigation tests](../../app/(main)/studio/(tenant)/knowledge/knowledge-screens.test.tsx) check result labels, exact Review links, filtered Prev and Next, the warning and empty states. The [bell tests](../../lib/studio/import-notifications.test.ts) exercise deferred decisions, removal, revoked access, reused parts and realtime publishing with test doubles.
- A local Chrome fixture at 360 and 1280 pixels checked keyboard links, the skip disclosure, exact same-second focus and the Review URL. It used rendered components and an intercepted local fixture. Signed-in end-to-end rendering and connected-channel observations remain for owner acceptance.

The task checkout stays active. The parent owns the progress tracker, full build and production rollback rehearsal. No live accounts, external providers or private data were used.
