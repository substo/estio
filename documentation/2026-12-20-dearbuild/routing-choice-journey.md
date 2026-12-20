# DearBuild 4.3e · Choose a discussion by purpose

The [browser journey](../../app/(main)/dearbuild/routing-choice-journey.browser.test.ts) connects **Saved comments** to the [authorized clarification service](routing-owner-clarification.md). Only the test connects them. The normal Workspace and its HTTP preview stay unchanged.

## Owner checks

- At 1440 × 844, the owner opened a saved Library comment about keeping notes. They left a filing draft unsent and chose **Check delivery → Preview routing**.
- Two **Import video** discussions had the same title. The notes discussion was busy. The other discussion concerned duplicate URLs. Both purposes appeared as options. The owner selected the duplicate warning with the keyboard. The view showed that purpose and one match. Delivery stayed unknown. The draft survived.
- The fixture revoked project membership during the next question. The service denied the answer before another inspection. The adapter mapped the denial to 403. The private dialog closed and focus moved to **Reload DearBuild**.
- After membership restoration, a new view at 390 × 844 compared filing 1. The owner corrected it to **Search sources** through the filing handler elsewhere. The old answer returned `changed`. The view discarded the options and required a refresh. The next check showed filing 2.
- The owner filed under **Import video** again. After comparison, the fixture inserted one attempt for filing 3 without a receipt. The answer returned only `delivery`. The existing preview showed a possible send. A correction to **Search sources** kept that warning on filing 3 while showing filing 4 as current. No further comparison or retry ran.

## Boundaries

The [fixture](../../app/(main)/dearbuild/routing-choice-journey.test.fixture.ts) simulates sign-in, independent history, work coverage, purpose confirmation, inspection authority and destination metadata. The test passes browser requests through the actual middleware and Product memory and filing handlers in process. Each comparison uses a fresh server reader. Its one answer uses the same reader and original owner entry. No clarification endpoint exists.

The test checks the exact preview request, opaque answer, allowed replies and probe arguments. Each metadata probe receives only environment, harness project and thread IDs. The original comment and goal remain in the private owner view. The routing exchange excludes that prose, filing text, draft, messages and private evidence. The browser stores no entries in local or session storage.

Around advisory reads the test compares all fixture rows and row versions in `public` and `studio`, plus relation permissions. Only setup, deliberate corrections, membership changes and the simulated attempt can change these records. Advice caused no dispatch, retry, work, permission change or approval. No product defect surfaced in this journey.

## Local verification

Use the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md) with the [current client only](routing-inspection.md#local-verification). Check `python3 scripts/local-heavy-work.py status` first. Run the scratch script under `python3 scripts/local-heavy-work.py run typecheck nice -n 18 zsh -f`. Block Node fetch, restrict Git to file transport and apply the [offline Chrome flags](locate-saved-view.md#offline-verification) in the scratch copy.

```zsh
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  'app/(main)/dearbuild/routing-choice-journey.browser.test.ts'
```

A scratch Git index combined `cc276882de1f171b368f01de0f618d79013c863b` with the two test files. Code tree `3b6295e43e6a437ac6a08dc40eb3b5fa9cb75bb6` passed one Chrome test with zero skips. Strict TypeScript 5.9.3 passed with no emit or incremental output. Inputs included the journey, its helper, the clarification and Locate fixtures, Workspace and imports. Git whitespace checks passed.

Node 26.6.0 used disposable PostgreSQL 17.10 on a private Unix socket and private Prisma 6.19.2. Schema validation retained the existing `SetNull` warning. This run excludes live authentication, real issuers, T3, providers, shared data, other browser engines, the full build and deployment.
