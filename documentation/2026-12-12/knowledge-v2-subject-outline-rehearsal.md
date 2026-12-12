# Knowledge v2 Phase 1.8 verification

The production rehearsal ran migrations `20261219217000_knowledge_v2_active_readers` and `20261219218000_knowledge_v2_subject_outline` in one rollback transaction. It used a five-second lock timeout and a 100-second statement timeout. It recorded aggregate counts and Boolean results.

| Check | Before | During | After rollback |
| --- | --- | --- | --- |
| Statement heads | 308 | 308 | 308 |
| Reader gate | On | On | On |
| Outline validator and v2 reader | | Passed | |
| Browser role cannot accept a setup | | Passed | |
| Outline validator and notice outbox removed by rollback | | | Passed |

All 15 distinct disposable Studio SQL suites passed with PostgreSQL 17. The setup test creates a subject with the v2 gate on. It checks offline waiting, compatible-device claims, nested topics, acceptance retries, stable IDs, instructions on the next claim, the Automatic default, and source authorization. The 66 focused tests cover the review screen and capture the model prompt. The focused TypeScript check passed. The full production build passed with database URL placeholders and dependency warnings. Tests used fixture model output.

The Mac reported a 10 GB applied disk floor. The build volume and the companion home shared the same APFS volume. Prebuild free space measured 29,102,829,568 bytes, below the general advisory. During the build it reached a sampled minimum of 21,501,313,024 bytes. Free space after the build measured 23,036,887,040 bytes. The paired Substo Mac reported a fresh Companion 71 heartbeat and zero active leases. Signed-in Devices, AI Settings, and Source Assistant evidence was unavailable for Estio and Substo.
