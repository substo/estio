# DearBuild plan approval and review · 23 December 2026

The keeper accepted `79178d22d26f583e2eb766d7680c8fa5fcc61165` on blue. The production build ID is `1QNkdojuVnCqwAg8o2OZO`. Both release branches reached this revision. The separate Home shortcut at `a2b2652f4` remains unpublished.

## What changed for the owner

- Describe the work first. The planner still uses the [saved defaults](astra-release.md) and recommends steps and models.
- In **Review plan**, use [Change models for this plan](one-plan-models.md) before approval. The selection applies once.
- After verification, use **Get a second opinion before push** for a fresh review of the same commit. Leave automatic push off to keep this choice.
- Work includes the confirmed Astra release. [An expired reservation](../2026-12-21-dearbuild/relay-restart.md#lost-reservation-before-delivery) allows a new plan only when DearBuild can confirm the edit was never sent.

## Verification

The keeper verified the backup, migration ledger, PM2, retirement of green and both post-switch health samples. No migration was pending or unfinished. The release added no runtime grants. Library Review remained off.

The Mac checked all 28 relay sources against the approved archive. It confirmed the target build and project before restart. The relay had no pending work or claims at the switch. It retained the existing Full access grant and reported six reasoning options and support for subagents. Two subsequent five-minute observations passed.

Before handoff, 43 focused checks and two compiled tests passed. Another 52 checks passed on the release with no skips. Chrome used simulated sessions and private databases. The public dashboard script matched the canonical build. Anonymous owner chat returned 403 and the anonymous relay request returned 404.

The signed-in Chrome check timed out. No live model call or task ran. A signed-in owner still needs to exercise these controls on this release.
