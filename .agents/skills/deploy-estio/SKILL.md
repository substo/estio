---
name: deploy-estio
description: Prepare, run, verify, and report an Estio production deployment through deploy-local-build.sh. Use for deployment requests, release preflights, post-deploy verification, or deployment failure analysis; do not use for Vercel deployments.
---

# Deploy Estio

Deploy the clean committed canonical Estio release through the repository-owned blue/green workflow. Caddy owns TLS and reverse proxying; Cloudflare provides DNS and edge proxying; the application runs on the self-managed Hetzner server. Never introduce Vercel deployment or cron assumptions.

## Establish the release state

Before any production mutation:

1. Read `AGENTS.md` and inspect `deploy-local-build.sh` if it changed since the skill was last used.
2. Report the current branch, commit, upstream relationship, and `git status --short`.
3. Follow [release workflow](../../../documentation/release-workflow.md). Require `release/studio-go-live` equal to the freshly fetched remote tip, containing the production manifest revision. All tracked inputs must be committed; untracked/ignored uploaded inputs are refused. Task worktrees merge first. Never deploy a sibling branch or dirty root.
4. Confirm `Caddyfile` and `.env.prod` exist without printing secrets. Check that required local dependencies are available.
5. Run targeted tests appropriate to the changed area. The deployment script performs the production build itself; avoid a redundant full build unless the risk or recent failure justifies it.
6. Check free space before a build. If the build volume has less than 25 GB free, run [automatic disk cleanup](../../../documentation/release-workflow.md#automatic-disk-cleanup). Before a standalone prebuild, run `python3 scripts/deploy-local-space.py --reclaim-cache` from the canonical checkout. Treat Mac disk targets as monitoring and cleanup advice only. Report shortfalls and Companion readiness separately. Never delay or block an approved deployment for a local disk target. Do not reserve another build for a prebuilt upload. Keep all Hetzner checks.

For builds on the companion Mac, apply the [shared-volume headroom and continuity checks](../../../documentation/release-workflow.md#companion-continuity-checks) before any prebuild. Record pre-build, peak and post-build free space. Capture the no-spend device readiness baseline for both editions.

If the branch, commit, or dirty-tree scope is surprising, stop before mutation and obtain direction.

## Choose the schema mode

`deploy-local-build.sh` supports `migrate-only`, `db-push`, and `migrate-then-push`. Its repository default can fall back to `db push --accept-data-loss`.

For an agent-run deployment, default to `PRISMA_SCHEMA_SYNC_MODE=migrate-only`. Use `db-push` or `migrate-then-push` only when the user explicitly approves the possibility of a schema sync that accepts data loss. Include the selected mode in the approval summary.

## Approval gate

Immediately before running the deployment, show:

- branch, commit, and included working-tree changes;
- tests completed and any skipped checks;
- selected Prisma schema mode and its risk;
- the exact deployment command;
- expected production effects, including backup, upload, PM2 process changes, Caddy switch, and background-service restarts or checks.

Require explicit approval for this production mutation; approval already granted in the session persists and must not be requested again. A request to inspect, build, prepare, or diagnose is not deployment approval.

## Execute the owned workflow

Run the repository script rather than recreating its internals:

```bash
PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh
```

Use the approved schema mode if different. Do not detach the process or conceal output. The script owns backup, local build, artifact upload, dependency installation, schema sync, blue/green cutover, Caddy validation, soak checks, automatic traffic rollback on switch failure, and service checks.

The server must have at least 3 GiB free both at preflight and immediately before the inactive slot is replaced. If either check fails, report the server shortfall and use the [server disk runbook](../../../documentation/server_maintenance.md) to preview cleanup under the lease. Local build-space checks are separate.

If the script fails, preserve the failure output and gather read-only evidence. Do not rerun, manually switch traffic, delete a slot, change Caddy, or repair production unless the user authorizes that separate action.

For a settings KMS key change or recovery, follow [settings KMS credential and verification](../../../documentation/release-workflow.md#settings-kms-credential-and-verification). Set `DEPLOY_VERIFY_SAVED_SETTINGS=1` to verify existing production envelopes before cutover without exposing their values.

For an approved standalone prebuild, use `ESTIO_RELEASE_BUILD=1 npm run build` after the normal preflight. Leave `.next` and the temporary environment overlay to the gated builder. Preserve the compiler cache when disk headroom permits. Follow [incremental deployment and recovery](../../../documentation/release-workflow.md#incremental-deployment-and-recovery).

## Verify and report

Report the matching `PUBLIC_BUILD_VERIFIED` event promptly with both sites and the build ID. State that service and retirement checks remain pending. Continue the owned deployment through exit. Record build, transfer, publication, public verification and acceptance times separately.

After a successful script exit, verify proportionately:

- `https://estio.co/api/health` responds successfully;
- `https://estio.co/api/version` matches the intended release when that endpoint is available;
- PM2 shows the expected web slot and required background services healthy;
- the public application serves through Caddy and Cloudflare;
- changed user-facing or operational behavior passes a focused smoke test;
- the [no-spend companion check](../../../documentation/studio-readiness-runbook.md#paired-mac-continuity-at-release) matches the preflight on Estio and Substo, with any missing signed-in evidence recorded. Report the Mac runtime separately from the hosted worker. A Mac restart belongs to a separately authorized companion update or recovery.

Return a concise report containing the deployed commit and dirty-tree state, schema mode, checks run, active slot or process when known, health/version results, service state, warnings, and rollback status. Never include secret values.

After a verified deploy, wait for the lease to release. Then run [automatic disk cleanup](../../../documentation/release-workflow.md#automatic-disk-cleanup). Include `Disk: <before> → <after> GB free (removed: N worktrees, N tmp dirs, N .next)` in the report. If free space stays below 25 GB, report the largest remaining items. At deployment or task handoff, record retire or keep for registered task worktrees. Follow [manual closeout](../../../documentation/release-workflow.md#checkout-retirement-and-full-build-artifacts) for work outside the automatic rules.

## Mandatory server guards

The owned script acquires the server lease before mutation and supervises every remote operation. Never delete a lock, bypass identity/ancestry checks, bootstrap automatically, or hand-switch traffic. The server forced-command gate rejects old raw deployment scripts. Inspect the serving manifest after soak; it records actual revision/build/fingerprint and previous identity. A guard checksum mismatch needs a reviewed installation, not a bypass. Preserve failure output and diagnose before any reviewed retry.

## Mac disk alerts

Follow [Mac disk pressure](../../../documentation/mac-disk-pressure.md) before prebuild and lease acquisition. On a shortage, give the disk thread the measured free bytes, target, pending artifact and protected paths. Check the local ship skill's DISK.md for routing. Recheck the volume before proceeding.
Run `python3 scripts/deploy-local-space.py --reclaim-cache` from the canonical checkout before standalone prebuilds. Review eligible task caches at handoff.
