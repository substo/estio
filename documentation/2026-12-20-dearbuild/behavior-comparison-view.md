# DearBuild 4.5e3 · Compare import behavior in Product

Open the confirmed **Import video** record in Product. Select **Compare import behavior**. For a shared record without a Product edition filter, choose Estio or Substo. Select **Read comparison**.

The dialog puts the approved sample beside the local Studio result for a second import, the original human notes and a retry. The citations identify the edition, Product revision, approved sample decision, original feedback and local test files. The samples are synthetic. Deployment and live behavior are unknown.

“The sample gives no preference” means that the available sample did not cover that criterion. “Evidence incomplete” means that at least one side is unavailable. The dialog keeps any available side visible. **Review difference** opens inline detail when a cited result differs from the approved sample. Review is read-only and the approved decision stays as recorded.

## Reader binding

The optional Product capability binds its reader to the exact confirmed Studio feature ID. The caller must establish that binding before passing it to Product. The reader receives the selected edition, current Product revision and a signal for the binding's lifetime. The strict public response carries only comparison values and citations. Display names and revisions alone cannot select a feature.

Closing the dialog, changing Product scope or selecting another edition discards the old result. Product checks the current record before requesting and displaying a response. An explicit denial from any request for the active binding clears the comparison and blocks further reads through that binding. Replacing or removing the binding ends its lifetime. Production supplies no reader.

[Browser contract](../../lib/build/behavior-comparison-api.ts) · [Local comparison evidence](behavior-comparison.md) · [Studio import test scope](library-import-observation.md)

## Local verification

The Chrome fixture mounted Product and the Form dialog at 1440 × 844 and 390 × 844. It checked the two-column and stacked layouts, focus containment, the visible keyboard outline, Escape, focus return and an unsaved identity edit. The cases covered both editions, a same-name record, a Product edition filter, partial evidence, invalid replies, stale reads and delayed denial.

Eight import comparison journeys, seven existing publication comparison journeys and two browser contract tests passed with zero skips. Strict focused TypeScript and Git whitespace checks passed in a private Git index snapshot of `ba62bae0` plus this change. The run used the local heavy work gate and a private Prisma client for imported types.

The browser intercepted every request and used synthetic comparison responses. The run covered the fixture only. It did not use live sign-in, a shared database or the serving application. Access loss while the comparison is idle is outside the browser contract.

[Chrome cases](../../app/(main)/dearbuild/behavior-comparison.browser.test.ts) · [Isolation procedure](../2026-12-19-dearbuild/combined-checks.md)
