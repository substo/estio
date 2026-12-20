# DearBuild 4.5d2 · Compare source changes in Product

Product shows **Compare source changes** only when a caller supplies a reader. Open the dialog and choose Estio or Substo. Select **Read comparison** to request the summary. The dialog keeps its edition separate from the Product list filters.

The dialog shows the earlier and later observation times in UTC with six fractional digits. Each row keeps the two names for one feature together. Features with the same name can occupy separate rows. A missing side has no supported feature link for that observation. **Page links and revisions** shows how changed code relates to a page, where the link came from, and the Product revisions.

The dialog distinguishes possible impact, incomplete coverage, a missing comparison, and no detected source change. Coverage gaps appear under the observation where they occurred. Deployment, app behavior, and links at publication remain unknown. The comparison leaves owner intent unassessed.

## Reader contract

The optional Product prop takes a browser callback. The callback receives one edition and a signal for the reader's lifetime. It returns a summary value or an explicit denial. The dialog checks each summary with the strict contract for the chosen edition. The future adapter must keep authority, observation selection, and handles on the server. [Server handoff](publication-summary.md) · [Browser contract](../../lib/build/publication-summary-api.ts)

Switching editions, closing the dialog, or refreshing clears the previous result. A delayed result cannot restore it. An explicit denial from any read in the current reader session clears the view and blocks further reads. This includes a denial from an earlier edition. Replacing or removing the reader ends that session.

Production supplies no reader. The callback creates no endpoint or background requests. [Product view](../../app/(main)/dearbuild/publication-summary.tsx)

## Local verification

The offline Chrome fixture mounted the real Product list and Form components with synthetic summaries. It intercepted every browser request. It checked the dialog at 390 × 844 and 1440 × 844, including initial focus, focus containment, a visible focus outline, Escape, and focus return. Both widths fit the comparison without horizontal overflow.

The journeys covered different names for one feature, equal names in distinct rows, missing sides, and exact UTC timestamps. They also covered edition changes, delayed replies, stale denial, invalid input, refresh failure, missing observations, incomplete coverage, and unchanged sources. [Browser journeys](../../app/(main)/dearbuild/publication-summary.browser.test.ts)

Seven browser journeys and two contract tests passed with zero skips. Strict focused TypeScript and Git whitespace checks passed. The checks ran under the local typecheck gate in a disposable archive of `cc276882` plus the comparison paths. The browser bundle excluded the server reader and Prisma. Focused TypeScript included existing Product imports that need generated types. The archive used one private Prisma client for that check. The fixture used no shared database, live sign-in, or serving application. [Archive procedure](../2026-12-19-dearbuild/combined-checks.md)
