# DearBuild architecture and thread settlement · 23 December 2026

## Owner controls

Open [DearBuild](https://estio.co/dearbuild) and select **Product → App architecture → Studio → Import video**. Use **Uses** to follow dependencies and **Used by** to find callers. The [agent guide](app-architecture.md) covers the same graph from a task checkout.

Keep active coding threads open. Closing a task in DearBuild can settle the verified T3 threads automatically. Use **Chats → Settle in T3** for an eligible older task. Settling in T3 alone does not close the DearBuild task. Use **Unsettle** before continuing an open task. The [settlement guide](thread-settlement.md) explains the checks.

## Keyboard focus and closed Library checks

Blue serves `c74fc44e751d0df1627a540a2444013880bf2534` with build `XOKV8KUWlRzmgIm7dZoOQ`. The [keyboard focus fix](app-architecture.md#keyboard-navigation) keeps the search field active when an earlier navigation completes. The deployed dashboard script matched the canonical file byte for byte. Chrome timed out during the signed-in check. The compiled browser checks used simulated sign-in.

The deploy found no pending migrations and no DearBuild runtime grants. The [private Library session](review-session.md) remains disabled. No private listener, Mac installation, new permission or AI task accompanied this release. The public version response omitted the private readiness receipt. The anonymous chart request returned 403. An empty anonymous Review POST returned 404. The checks sent no comment.

At 18:06 and 18:11 UTC, both public checks confirmed the same build and dashboard checksum. Estio health and the Substo home page returned 200. The private routes retained the same access restrictions.

The release keeper confirmed the backup, retirement of green and both scheduled health samples. All required PM2 services were online. The migration ledger had no pending or unfinished entries. The Mac relay had a fresh heartbeat with no queued or sending requests, active claims or expired claims. Companion 115 was ready. The keeper retained both protected checkouts.

## More request links and Work summaries

The keeper accepted `474cb9ad6e299b77740b18e98c84e028f4240e36` on green with build `wuHy3c215nH39btZ2BYEj`. Blue retired. The backup receipt matched, all required PM2 services were online and both samples passed. The ledger had no pending or unfinished migrations. No DearBuild runtime grants changed.

The [source scan](app-architecture.md#additional-request-links) found 40 features, 2,983 nodes and 120 requests. The server build contained graph digest `afbf6dc9237ec5d30bc5b10b8d64caeda9988748836b2d417a201d673c037f53` and the three Work summaries. Neither appeared in static browser files. The deployed dashboard asset matched the canonical build. Anonymous chart and chat calls returned 403. The anonymous relay call returned 404.

At 16:05, 16:10 and 16:15 UTC, Estio, Substo and the existing Mac relay responded. Companion 115 was ready at acceptance. Both Git branches matched the deployed revision. The relay remained at `2da871a37`. No AI task or grant change ran. The signed-in production check remains open because Chrome timed out. The 25 isolated browser checks used simulated sign-in.

## Selected feature paths and recovery · 23 December

The keeper accepted `2da871a370e945a4ac2d5c6d630f5321cd61ed31` on blue with build `yDIM6zj7eoMGAwJ11sX8r`. Green retired. Both health samples passed. The backup receipt matched, all required PM2 services were online and the migration ledger had no pending or unfinished entries. The release introduced no runtime grants.

All 29 relay source files matched the canonical checkout. The installed bundle has SHA-256 `38ed732b152f6826b1c2dd866ffd649ce73779601d30006c22a754b200508ccf`. The private preflight found no pending work before or after the switch. The new relay confirmed all six model settings. At 15:22, 15:27 and 15:32 UTC the same process reported a fresh HTTP 200. Estio and Substo responded at each check. Companion 115 remained ready.

The deployed dashboard asset matched the local build. Its server graph covered 40 features and 2,983 nodes. Anonymous architecture requests returned 403. The browser connection was unavailable for a signed-in production check. No live model call or thread settlement ran. [Receipt recovery](../2026-12-21-dearbuild/relay-restart.md#interrupted-turn-receipt) was tested with an isolated process.

## Initial chart release · 23 December

Both published branches reached `7318669e3c2d2b3aa5ac6aef3b1aa19a0643f935`. The green build is `U8_X2WXUDmKoIzTm3t5Oa`. The [migration](../../prisma/migrations/20261223040000_dearbuild_thread_settlement/migration.sql) adds a nullable settlement receipt to the first turn. Existing tasks received no automatic enrollment.

The previous Mac bundle came from local commit `f03200c52ef7901be97b4893843c69d2764f8d8b`. Its changes to relay inputs were in [inventory](../../scripts/build/chat-delegation.ts) and [settlement](../../scripts/build/chat-settlement.ts). The later release includes both. The previous bundle had SHA-256 `fc53fa3112f0b2c54d13ceda5349732c374af7bfccc1db1df41321c982998a52`.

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
