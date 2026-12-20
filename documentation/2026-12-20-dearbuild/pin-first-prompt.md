# From one Library pin to the first local prompt

The [single-comment journey](../../app/(main)/dearbuild/one-library-story.browser.test.ts) asks “What should happen if I add the same video URL twice?” before any job or conversation exists.

## What the test checks

1. Start one disposable database with a paused queue and a synthetic review profile. Use the [existing journey](one-library-story.md) to save one private pin, rename **Add source** to **Import video**, file the pin and share new project text. Keep the rule out of guidance until separate acceptance.
2. Open the lookup-only Workspace. Check the Estio suggestion and the weak Substo match. Select **Add source** by alias. Open both cited records. Keep the exact Estio question and selection from the browser request. Close the page and end the simulated session.
3. Exercise the [first-question reader](../../lib/build/subject-briefing.ts) under separate simulated enrollment. The unselected question returns only the feature ID, revision and edition for owner confirmation. A review grant cannot send the suggestion to the child or authorize the selected question.
4. Check the policy revision and edition. A mismatched policy denies the read. Substo has no accepted guidance. Neither attempt sends a frame or installs input.
5. Give the selected Estio question a fresh `read-guidance` grant for the reserved run. Compare the entire private exchange and first input. Refuse replay. Compare all public, admission and guidance evidence rows before and after the harness stage.

The [parent](../../lib/build/pin-first-prompt.test.fixture.ts) calls the real [bridge](../../lib/build/new-conversation-bridge.ts). The [synthetic child](../../lib/build/pin-first-prompt-harness.test.fixture.ts) calls the real [hook](../../lib/build/new-conversation-hook.ts) on descriptor 3. Descriptor 4 captures the result in memory. The child receives no database URL, account proof, grant or selection in arguments or environment. Standard output and standard error must stay empty.

The first input must contain the existing planning instructions, one evidence block, the owner delimiter and the original question once. The general instructions name both apps. The evidence contains only Estio guidance and an empty shared scope.

- **Rule** — Reuse the existing source for a duplicate video URL. Preserve human notes.
- **Approval reason** — A repeated import must keep the owner's annotations intact.
- **Citations** — The accepted decision at revision 2 and its original project feedback at revision 1. Both use the project, feature and record IDs from this history.
- **Excluded** — Private comment, goal, filing details, submission and review references, original feedback prose and draft reason. Work and release stay unknown.

## Scope

This checks a local fixture only. The owner session, publication, enrollment, destination and disclosure grant are synthetic. The test stops at the first input. It cannot verify live authentication, durable replay protection, provider behavior or an agent response. No worker, T3 service, model, shared database, full build or deployment participates.

## Local verification

The source tree `cc80c9ba92d33df6a3fc6a18531f7dfc2b004469` combined `e67f4722d5fd07744d5fd492da2adcee2859e424` with the three test files. This report followed the run.

**41 tests passed. Zero failed or skipped.** Strict focused TypeScript and Git whitespace checks passed. The owner made ten lookup requests. The harness installed exactly one first input. The queue stayed paused. No job, discussion, routing activity, guidance permit or other row change appeared during lookup or the harness checks.

The run used Node 26.6.0, local Chrome and PostgreSQL 17.10 on private Unix sockets. Prisma 6.19.2 reported the existing required-field `SetNull` warning. Node reported the `module.register()` deprecation.

To repeat the story from the candidate, use a temporary index and the [guarded runner](../../tests/dearbuild-review-runtime/run.py). The runner archives that index, copies Prisma packages privately and checks generation paths. It disables GPU and background networking in the temporary browser fixture.

```zsh
set -e -o pipefail
scratch=$(mktemp -d /tmp/dearbuild-pin-check.XXXXXXXX)
trap 'rm -rf "$scratch"' EXIT
export GIT_INDEX_FILE="$scratch/index"
pin=e67f4722d5fd07744d5fd492da2adcee2859e424
git read-tree "$pin"
git add -- 'app/(main)/dearbuild/one-library-story.browser.test.ts' \
  lib/build/pin-first-prompt.test.fixture.ts lib/build/pin-first-prompt-harness.test.fixture.ts
git diff --cached --check "$pin"
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run typecheck nice -n 15 python3 tests/dearbuild-review-runtime/run.py --library-story
```

For the 41-test run, a scratch copy of the runner also included `lib/build/new-conversation-briefing.db.test.ts` and `lib/build/new-conversation-bridge.db.test.ts` in `checks`. The TypeScript inputs also included `lib/build/pin-first-prompt*.test.fixture.ts` and `lib/build/new-conversation-harness.test.fixture.ts`. The repository runner stays unchanged.
