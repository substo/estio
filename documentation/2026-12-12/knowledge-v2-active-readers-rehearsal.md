# Knowledge v2 Phase 1.7b verification

The production rehearsal used one rollback transaction with a five-second lock timeout and a 100-second statement timeout. It applied migration `20261219217000_knowledge_v2_active_readers` and called the public reader, synthesis snapshot, Library preview and Studio research search. It checked the browser-role privileges. The rehearsal returned aggregate counts and Boolean results.

| Check | Before | During | After rollback |
| --- | --- | --- | --- |
| Statement heads | 308 | 308 | 308 |
| Reader gate | On | On | On |
| Change notice outbox | Absent | Present | Absent |
| Public private-data boundary and browser-role access | | Passed | |
| Synthesis snapshot, Library preview and Studio search | | Passed | |

All 15 distinct Studio disposable SQL suites passed. The Knowledge watches script runs the AI routing suite. That suite includes the lease-based Automatic Add, Ask-first, Confirm and Skip cases. It verifies outline rendering data, search, saved answer citations, Undo, Location isolation, notice uniqueness and the overview stamp fence. The suite also runs the application's actual subject outline query against the new Statement and verifies its removal after Undo.

The 62 focused and screen tests and the focused TypeScript check passed. The full production build passed with database URL placeholders and existing dependency warnings. The verification used fixture model output. It did not exercise a signed-in production browser, send a production notification or call a paid provider.
