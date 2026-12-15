# Knowledge v2 Statement bullet citations

## Defect

The release owner reported 18 broken citation links in the signed-in Harbour Library fixture. The six unique IDs represented saved evidence. The Bullets view used each ID as a Statement address and returned 404. Full text used the Statement ID, revision and evidence ID to open the saved citation. The supplied paired Location check matched all 83 approved Statement bullet references to evidence on their own revisions.

## Change

- Resolve each Statement bullet against the exact revision read for the subject outline. The existing saved evidence resolver checks the active Location, reader and citation. The page receives the link targets separately from the capped list of Full text evidence previews.
- Reuse the saved evidence viewer and its Back focus mechanism. Each repeated citation has its own focus target. Overview, topic and Markdown brief citations use their existing Statement addresses. Statement History uses the Statement address and history anchor.
- Keep plain legacy bullets readable. For structured legacy bullets, keep an explicit full-text Statement reference when the target exists in the same Location and subject and meets the target status and visibility checks. An exact evidence tuple takes priority. Unavailable references render as bullet text without a link.
- Read the Statement headline and bullets from the same head revision as their citation targets. Cascade steps continue to show their own state.

## Verification

- The new render test failed on the baseline with zero saved evidence links. It passed after the change. It covers repeated citations, distinct focus targets, mixed legacy text, missing targets and unchanged Statement addresses. The route test opens a historical quote and rejects the wrong revision and a malformed address.
- The disposable PostgreSQL suite passed 136 tests and its SQL assertions. It covered a cited 21st evidence item when Full text shows 20, a revision change, an older saved link, a restricted current citation and scoped Location reads.
- The synthetic Chrome suite covered 320, 360, 390, 430, 768 and 1280 px in light and dark. It opened the exact saved position from the keyboard, checked the quote and page width, and verified focus return after Back. The existing Review, empty state and mobile checks also passed.
- The focused UI and policy suite passed 92 tests. Strict TypeScript reported zero diagnostics. `git diff --check` passed. A broader run also exercised a synthesis routing test that failed because its expected reason is “background work” and routing returned “no authorised subscription owner.” The routing code and test are outside this change.
- Previously copied evidence IDs in Statement URLs still return 404. A newly rendered citation uses the saved evidence URL.
- The release owner retains signed-in acceptance and release integration. Verification used disposable data and an intercepted browser fixture. It included no live data or deployment.
