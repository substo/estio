# Ask a question before choosing a product

The [browser journey](../../app/(main)/dearbuild/owner-lookup-journey.browser.test.ts) opens a fresh lookup-only Workspace on the restored Library fixture. The owner chooses **Estio**, leaves the product list closed and leaves the name and alias field empty.

## Current local result

“What should happen if I add the same video URL twice?” now suggests **Import video** without a selection. The owner can inspect both citations while the product stays closed.

| Edition | Approved guidance | Accepted decision | Original feedback |
| --- | --- | --- | --- |
| Estio | Reuse the existing source and preserve human notes. | `estio-duplicate` revision 4 | `estio-feedback` revision 1 |
| Substo | Create a separate source for each import. | `substo-duplicate` revision 2 | `substo-feedback` revision 1 |

The [search](../../lib/build/briefing-search.ts) ignores the opening “What should happen if” during ranking. The name, alias and one accepted decision cover **three of four** terms. “Twice” still counts. The two-thirds threshold stays in place. Changing “add” to “delete” or “change” leaves only two matches. Both questions return `review / weak`.

The question stays unchanged across previews, citation checks and edition changes. Only **Select suggested product** opens the overview in this journey. The next preview uses that explicit selection. The [single-comment story](one-library-story.md) also checks the case where only Estio has an approved rule.

Code tree `7780050943daff685adf629b73298a1b69341369` passed strict targeted TypeScript and all 54 tests in `--lookup-journey` with zero skips. Each question-first visit made eleven reads in one tab at 390 × 844 and 1440 × 844. All fixture tables stayed unchanged.

The same isolated runner also passed 62 tests with zero skips using the `briefing-search`, `subject-briefing`, `briefing-work`, `agent-briefing` and `new-conversation-briefing` database suites. The [search tests](../../lib/build/briefing-search.db.test.ts) cover other features, a process, conflicting actions, private fields and inactive evidence. Separate decisions and goals cannot combine to reach the threshold.

## Historical baseline before the change

| Action | Result |
| --- | --- |
| Ask “What should happen if I add the same video URL twice?” | **The match was weak.** The handler returns `review / weak` with no subject, guidance or selection. The question stays in the field. |
| Ask “Improve how we add videos.” | The handler suggests **Import video**, Product revision 3. Estio guidance says to reuse the existing source and preserve human notes. |
| Open the accepted revision and original project feedback | The history opens `estio-duplicate` revision 4 and `estio-feedback` revision 1. The original retains its leading and trailing spaces and its CRLF. Closing each citation returns keyboard focus to its button. The product stays closed and the suggestion stays visible. |
| Switch to Substo and preview again | The question stays in the field. Substo returns its own decision to create a separate source for each import of a duplicate URL. Returning to Estio requires a fresh preview. |
| Choose **Select suggested product**, then **Preview guidance** | Selection loads one overview. The next preview sends the exact Estio subject ID and revision with the unchanged question. Restoring the first question now returns the same accepted Estio rule through the explicit selection. |

The natural question matches three of five meaningful terms. The approved label and alias supply “video” and “add.” The active decision supplies “URL.” “Happen” and “twice” have no match in the ranked evidence. The threshold is two thirds. The existing strong question leaves two terms after filtering, and both match. Original feedback remains available as a citation. Its wording does not contribute to ranking. [Search rules](../2026-12-19-dearbuild/briefing-search.md) · [Strong question fixture](../../lib/build/test-fixtures/library-history.test.data.ts)

The weak preview gives a general instruction to clarify the question or review a subject in Product. It shows no matched terms or suggested wording. This leaves an owner who does not know the feature name or alias without a clear way to reach the saved rule from the original question.

## Reproduce

Stage the changes first. The runner archives the Git index and validates and generates Prisma in its private directory.

```sh
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run typecheck nice -n 18 /usr/bin/sandbox-exec \
  -p '(version 1) (allow default) (deny network-outbound (remote ip "*:*")) (allow network-outbound (remote ip "localhost:*"))' \
  python3 tests/dearbuild-review-runtime/run.py --lookup-journey
git diff --check
git diff --cached --check
```

## Baseline verification

Source tree `414c83ce0b05bb895198e27af303a39bc41ba39e` passed focused strict TypeScript and all 54 tests with zero skips. Node 26.6.0 reported the existing `module.register()` deprecation. Prisma 6.19.2 reported the existing required-field `SetNull` warning.

Chrome 159.0.8154.108 passed at 390 × 844 and 1440 × 844. Each visit made ten read requests and stayed in one tab. Every fixture table matched before and after each visit, including jobs, conversations, control and launch records.

The browser uses synthetic sign-in and intercepted requests. Real middleware, owner lookup, preview and history handlers run in process against a disposable PostgreSQL 17.10 restore. The fixture has one confirmed feature and accepted rules for both editions. The [Library capture story](one-library-story.md) covers saving and approving new feedback separately. Live authentication, full serving, external services and deployment remain outside this check.
