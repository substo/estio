# Older and newer Filed comments · 3.5e4

Open an owner-confirmed Estio Studio feature in Product. For a shared feature, choose **Estio** in the App filter. Open **Filed comments**. Use **Older comments** and **Newer comments** to move between pages.

The page number shows your position. A warning identifies unverified filings. An empty page can still have an older page. **Refresh filed comments** starts at the newest page.

Opening a row checks the same page again. The original appears only after the row, original observation and current filing agree. A correction or removal refreshes the same page and asks you to choose again. A historical comparison still requires review. **Back to filed comments** returns focus to the selected row. Closing the dialog returns focus to Product and preserves open drafts.

The [view](../../app/(main)/dearbuild/filed-comments.tsx) keeps incoming cursor boundaries in the open dialog. It reads pages again on return and uses the latest continuation from each read. A Product change or HTTP 409 clears the boundaries and requires a new selection. The Workspace still handles late access denials and a disabled Product memory response. [Paging contract](feature-comments-paging.md)

## Local checks

The [Chrome tests](../../app/(main)/dearbuild/filed-comments.browser.test.ts) traverse 45 tied comments in pages of 20, 20 and 5. They return from page 3 to page 1. They check keyboard operation, focus return, disabled controls and overflow at 1440 × 844 and 390 × 844. They also cover an empty page with a continuation, changes during selection, cursor conflict and late responses.

The [handler journey](../../app/(main)/dearbuild/filed-comments-owner-journey.browser.test.ts) passes the browser requests through middleware and the Product memory handlers. It uses simulated Clerk, synthetic filings and PostgreSQL on private Unix sockets. It verifies the original comment on page 3 and compares database state before and after the reads.

Use the [private archive setup](../2026-12-19-dearbuild/combined-checks.md) under the local heavy work gate. Use the [five schema and output pairs](guidance-consent-storage.md#local-checks). Validate and generate only inside the scratch archive. Add `--disable-gpu` to Chrome in the archive and block Node fetch.

Use the [Filed comments regression suites](feature-comments-view.md#reproduce) for the offline run and focused strict TypeScript. Include Workspace, the transport, middleware and both POST handlers in the compiler inputs. Turn off emit and incremental output. The checks cover local browser and handler behavior. Live sign-in, production proxies, physical touch, screen readers and release behavior remain outside this run.

Staged code tree `b9030d482499dc47a8cc571e28418ba973c7e6d9` passed **290 tests with zero skips**, focused strict TypeScript and Git whitespace checks. The run used Node 26.6.0, Chrome 159.0.8154.108, TypeScript 5.9.3, Prisma 6.19.2 and PostgreSQL 17.10. Prisma validation reported the existing `SetNull` warning. The scratch archive and generated clients were removed.
