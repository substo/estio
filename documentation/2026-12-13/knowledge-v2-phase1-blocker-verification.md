# Knowledge v2 Phase 1 blocker verification

## Regression

On release base `4ac01d14`, the new tool inventory test called the companion's actual `tools/list` handler with every registered tool. The installed MCP SDK rejected `tools[6].inputSchema.type` with `Invalid input: expected "object"`. The seventh tool was `propose_paste_change`. The repaired inventory passes the same SDK check. The original operation parser still checks required fields, target counts, expected revisions and reading levels. SQL still checks exact evidence against the current paste section.

The companion tests cover a missing tool, a reported tool error, an old free-text failure reply, and a provider failure after requesting completion. Each case makes zero checkpoint calls. A pure Skip makes one checkpoint call after a successful provider outcome. The Codex prompt-capture test also rejects a harness error event followed by a completed turn. The Knowledge settings screen test checks both saved modes, the submitted field, and the read-only view. The disposable autonomy suite checks the scoped setter and reader and verifies that Ask first stages proposals.

## Disposable database and test suites

All 16 `scripts/test-studio-*.sh` suites passed with PostgreSQL 17 on PATH and `LC_ALL=en_US.UTF-8`. All 311 targeted tests passed, including companion, prompt-capture, tool registry and Knowledge screen tests. Screen tests used `TSX_TSCONFIG_PATH=tsconfig.jsx-test.json`.

A stub adapter used the companion handler, its Unix-socket MCP broker, the real device tool command and the leased queue against the disposable routing database. It read the complete Phase 1 base fixture, listed the outline, searched Knowledge and sent ten `propose_paste_change` calls through the SDK-validated inventory. There were zero saved sections when the stub requested completion. After it returned `section_ready`, the real queue completed the job. The database reported `succeeded`, ten applied Add changes and ten quote anchors. This checks transport and apply with the real schema. Model reasoning and signed-in UI behavior still need the production acceptance run. The test made no provider calls.

The focused typecheck found five existing spread-type diagnostics in the Knowledge screen test. The unchanged release-base copy produced the same five diagnostics. The change adds none. The optional whole-repository typecheck exhausted its 4 GiB Node heap.

## Batch 6 release gate

The build checkout and companion home share the APFS data volume. The 06:24:35 UTC sample showed 19,292,549,120 free bytes. The release procedure requires a 20,000,000,000-byte companion floor plus 12 GiB of build headroom, for a total of 32,884,901,888 bytes. The shortfall was 13,592,352,768 bytes. The owned cache preflight deferred reclaim because a Next server was running. No approved alternate build host was available.

Batch 6 stopped before the full build, push or deployment. The canonical remote tip at the check was `4ac01d14`. This change needs no migration. No production data was changed and the companion restart is pending. The live HTML and the canonical checkout both reported the existing build `_aS-GMXGVtrNtz6bSPgSw`.
