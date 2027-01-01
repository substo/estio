# DearBuild owner feedback and history · 1 January 2027

## Owner workflow

Open **Leave feedback** in Estio Library. Choose **Add source** and write the comment.
Select **Save under Import video** if it describes that feature. Save once.
Open **Saved comments** or **Product → Estio → Import video → Filed comments**.
Use **Locate in Library** to see the control in the active Location.

In **Saved comments**, select the comment or goal you want to share.
**Discuss this** and **Create a task** open editable drafts. Only the target label carries over by default.
Review the text before sending. Creating a plan requires a separate action. The plan requires approval before edits.

## Verification before publication

The [December record](../2026-12-28-dearbuild/progress.md) describes the previous candidate.
The new application commit is `d16dd7165`. Strict TypeScript passed for 29 changed files and their imports.
The [archive runner](../../scripts/test-dearbuild-combined.py) ran 21 focused files with disposable PostgreSQL.
All 130 checks passed. None failed, stopped early or skipped.

- The phone test lost the response after commit. Editing and restoring the comment, goal and feature left one comment and one link.
  Recovery lasts while the form is open. If the tab closes, check Saved comments before another save.
- An existing owner link from another release required explicit selection. Removing the link invalidated a pending save.
  A verified placement can remain selected across unrelated releases only with a complete comparison.
- A fresh reader, Ask AI and a plan retrieved scoped history. The tests inspected prompts with simulated delivery.
  Rollback retained historical reports and removed the excluded commit from the release evidence.
- The owner could navigate between a tracked thread and a separate plan after reload.
  A reference grants no control over that thread.
- Saving alone started no work. The draft tests checked separate consent, edition changes and withdrawn access.

## Production acceptance

Check the owner filing permission and Library link in Settings. Keep private Review and routing unchanged.
Use one approved test comment. Reopen it from both views, locate the control and discard any test draft without sending.
Compare the connected reader for “Improve how we add videos” and “Import video” in each edition.
Keep reported outcomes separate from accepted decisions and live behavior.
These local checks do not establish production acceptance, physical phone behavior or a live model result.
