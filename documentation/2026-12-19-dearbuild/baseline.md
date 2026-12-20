# DearBuild baseline before implementation

Checked the plan commit bff199e2 against the release source 3b7c7ee7 on 19 December 2026. All 29 task identifiers are unique. Each numbered dependency refers to an earlier task. Local document links resolve.

## Repeatable test

Run this focused suite before and after integrating the first three tasks. The loopback URL is a placeholder for Prisma initialization. No live database, API, worker, subscription or deployment is required.

```sh
NODE_ENV=test DATABASE_URL=postgresql://127.0.0.1:1/dearbuild_test node --import tsx --test --test-reporter=tap lib/build/*.test.ts lib/auth/estio-public-site-policy.test.ts lib/auth/host-routing-policy.test.ts
```

Baseline result was 93 passes, 1 failure, 0 skipped. The earlier run without a database URL also failed to initialize Prisma for the conversation tests. The command above resolves the initialization issue.

The existing assertion in `lib/build/experience.test.ts` expects the WhatsApp integration settings screen under CRM. The route classifier in `lib/build/experience.ts` puts it under Account & onboarding with the shared product. The screen now uses `/settings/integrations/whatsapp`. Substo's settings allowlist omits this route.

Track this under phase 1 map reconciliation. Check product classification and edition access separately. Preserve the shared settings cases. Confirm the full suite passes after the correction. Do not ignore or remove the failing test.

## Combined acceptance

- Confirm the diagnostics cannot start a claim, a talk turn or a release action. Test against a fake unpaused queue with pending work.
- Check direct and legacy links to the product, design and specific records. Deny Substo, impersonation and Location-only administration. Preserve existing operations and public site routing.
- Compare the two edition filters with allowed routes and explicit product decisions. Verify that moved and shared settings are correctly distinguished.
- Report new failures separately from the baseline. Record live checks separately from fixtures and local source checks.
