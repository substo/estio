# Choose a suggested product

## Reproduce

In lookup-only Product, choose an edition and leave the product list unselected. Enter a question and choose **Preview guidance**. Expand **Reason and citations** in the advisory preview. Open an accepted revision or its original feedback.

On base `cbf47a8e`, both offline Chrome cases found a selected row immediately after opening the first citation. The selection discarded the advisory preview. [Regression tests](../../app/(main)/dearbuild/owner-lookup.browser.test.ts)

The citation now opens its exact revision in its own scope. **Close history** returns focus to the citation. The question, edition and advisory preview stay visible. The next preview remains unselected.

Choose **Select suggested product** to select the confirmed record by its validated edition, ID, revision, kind and scope. The choice is local and loads the existing Product overview. Choose **Preview guidance** again to use the selected record with the same question.

## Verify

Stage the source and tests first. The runner archives the Git index and generates Prisma in its private directory.

```sh
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run typecheck nice -n 18 python3 tests/dearbuild-review-runtime/run.py --lookup-journey
git diff --check
git diff --cached --check
```

Staged tree `faecacf9` passed focused strict TypeScript and all 52 tests with zero skips. The existing Prisma `SetNull` warning appeared.

Chrome checks use 390 × 844 and 1440 × 844 viewports. They cover keyboard focus, both citation types, edition and shared scopes, and duplicate names. They also cover stale or absent catalog entries, late replies, conflict refresh and access denial. The request trace verifies that opening or closing a citation leaves selection unset. Explicit selection loads one overview and waits for the next preview action.

The runner also repeats the old alias, selected-product and normal workspace journeys. Advisory checks use simulated responses. Existing restored journeys use synthetic sign-in and disposable PostgreSQL. Verification excludes live sign-in, external services, a full build and deployment.

## Combined verification

Local candidate `3df899d6` passed the same 52 tests with zero skips and focused strict TypeScript. The advisory checks confirmed that reading evidence leaves the feature unselected at both widths. Changing the edition or question cleared the citation. A late denial cleared the replacement suggestion. The [restored owner journey](owner-lookup-journey.md) passed separately in the same run with simulated sign-in.
