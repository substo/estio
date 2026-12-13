# Knowledge v2 Phase 1 CLI event verification

The Codex 0.177.3 regression fixture follows the event sequence in [acceptance run 2](knowledge-v2-phase1-acceptance-run-2.md#diagnosis). It uses synthetic text and redacted identifiers. On release tip `97801d89`, the test failed with `invalid_provider_result` after the recorded sequence reached `turn.completed`. The repaired adapter accepted the same sequence.

The isolated Codex 0.177.3 canary passed with the suppression setting and recorded zero startup warnings. It also passed without suppression and recorded one startup warning. Claude 2.1.346 passed the same synthetic paste canary through its native stream and tool inventory checks. These probes used the installed subscription logins and a mock Knowledge broker. They made no production database calls. The Codex check confirmed available subscription quota. The Claude CLI recorded that its organization disabled extra usage. No admission cache for the running companion was written.

All 274 companion and Knowledge tool tests passed, including prompt capture, pure Skip, missing tool, setup proposal, admission cache, and redacted trace checks. All 16 disposable Studio PostgreSQL suites passed on PostgreSQL 17 with `LC_ALL=en_US.UTF-8`. The focused TypeScript check passed with zero diagnostics.

## Batch 7 release gate

The build checkout and companion share the same APFS volume. After the approved cache preflight, the volume had 30,255,763,456 free bytes. The release procedure requires a 20,000,000,000-byte companion reserve and 12 GiB of build headroom, for a total of 32,884,901,888 bytes. The shortfall was 2,629,138,432 bytes. The preflight found no eligible compiler cache to clear.

The required full build, push, deploy and companion restart remain pending. The remote release tip was `97801d89` and the clean canonical checkout was at `28c7aace`. Live HTML and the canonical `.next/BUILD_ID` both reported `8DL01plGndjBGAGFPfOTL`. Read-only SQL showed the v2 reader gate on and 308 Statement heads. The LaunchAgent still ran PID 13587 from the canonical checkout. Production admission and signed-in UI continuity checks wait for the release.
