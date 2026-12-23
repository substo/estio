# DearBuild architecture and thread settlement · 23 December 2026

## Owner controls

Open [DearBuild](https://estio.co/dearbuild) and select **Product → App architecture → Studio → Import video**. Use **Uses** to follow dependencies and **Used by** to find callers. The [agent guide](app-architecture.md) covers the same graph from a task checkout.

Keep active coding threads open. Closing a task in DearBuild can settle the verified T3 threads automatically. Use **Chats → Settle in T3** for an eligible older task. Settling in T3 alone does not close the DearBuild task. Use **Unsettle** before continuing an open task. The [settlement guide](thread-settlement.md) explains the checks.

## Releases

Both published branches reached `7318669e3c2d2b3aa5ac6aef3b1aa19a0643f935`. The green build is `U8_X2WXUDmKoIzTm3t5Oa`. The [migration](../../prisma/migrations/20261223040000_dearbuild_thread_settlement/migration.sql) adds a nullable settlement receipt to the first turn. Existing tasks received no automatic enrollment.

The installed Mac bundle comes from local commit `f03200c52ef7901be97b4893843c69d2764f8d8b`. The web release excludes this commit. Its only changes to relay inputs are in [inventory](../../scripts/build/chat-delegation.ts) and [settlement](../../scripts/build/chat-settlement.ts). Carry these checks into future relay builds. All 29 source paths in the unmodified web revision matched the canonical checkout. The installed bundle has SHA-256 `fc53fa3112f0b2c54d13ceda5349732c374af7bfccc1db1df41321c982998a52`.

## Checks

- The isolated production build and both compiled tests passed. The [combined suite](../../scripts/test-dearbuild-combined.py) passed 2,244 checks from 306 files at the exact web revision. There were no failures, cancellations or skips.
- The [two-slot browser journey](app-architecture.md) used simulated sign-in, a local TLS proxy and disposable PostgreSQL. All 25 checks passed. The actual owner session on production remains unverified. The browser connection timed out.
- The live dashboard file matched the production build byte for byte. It included the chart, task answers and settlement controls. The server contained graph `014646e9c9a0ebf198829d09cd453bdc1b1375db0dd4e24184e030265b909ac8`. Static browser files did not contain that digest. Anonymous chart requests returned HTTP 403 with and without the Estio filter.
- The [Mac inventory checks](thread-settlement.md#mac-inventory-check) passed with the additional local guard. Focused strict TypeScript passed with the project settings. The initial standalone compiler command omitted the repository aliases and current JavaScript library settings.
- The old relay recorded HTTP 503 during cutover. It recovered before the switch. The Mac confirmed the public and private build, Full access, subagents, both models and all six reasoning options. Preflight found no queued or active work before stopping, after stopping and after restart. The previous launcher and bundle remain available for recovery.
- No live task, model prompt or bulk settlement was part of this deployment. A future authorized task must verify the live terminal transition. Private Library Review stays off.

## Acceptance

The keeper verified the backup receipt, applied the migration once and confirmed the nullable column. No unfinished migrations or new DearBuild runtime grants remained. Green served the expected version. Blue retired at 14:16 UTC. Both post-drain samples passed. Required PM2 services were online and Companion 115 was ready.

The Mac checks at 14:16, 14:21 and 14:26 UTC confirmed the same running relay process, fresh HTTP 200 responses, the public build, health and Substo home. The private check still reported an idle queue. The release log is `/tmp/estio-deploy-20261223-160518.log` on the Mac.

The task checkout remains active because it holds the unpublished Mac guard and these records. The owner chat checkout is in use. Reassess after integration and the end of both sessions. Cleanup removed 49,553,408 bytes of test archives and disposable bundles. The separate Home shortcut remains unpublished.
