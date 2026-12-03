# Knowledge subject structure verification

## Browser fixtures

- [Desktop, 1440 × 900](desktop.png) shows grouped topics in the left rail, the Library route and takeaways in the middle, and docked Knowledge chat on the right.
- [Empty subject, 1440 × 900](empty.png) shows the overview and reading empty state.
- [Mobile, 390 × 844](mobile.png) shows the Topics control and takeaways in the first viewport.
- [Mobile topics, 390 × 844](mobile-topics.png) shows both topic groups in the drawer with keyboard focus visible.

Chromium ran the subject page, topic tree, takeaway presentation and chat dock with fixture account, query and chat data. Checks covered category filtering and clearing, topic navigation, a topic with zero takeaways, horizontal overflow, topic menu and rename dialog opening from the keyboard, initial edit focus, tab containment in the mobile drawer, Escape and focus return. The fixture did not exercise signed-in Next.js navigation or save to production. T3 preview twice reported “Preview automation snapshot timed out after 15000ms.” The checks used Playwright with the installed Chrome browser.

## Local database and model contracts

The PostgreSQL 17 AI routing suite exercised the migration, Curator decisions through proposal and approval, Learn checkpoints and the owner-authored command’s permissions, audit and idempotent retry. Focused TypeScript tests covered committed aspect source discovery, rejection of invented source paths, line-and-blob verification, and the Knowledge screens.

## Substo seed

Read-only production checks confirmed the Substo business subject and seven approved takeaways in the Knowledge reference. The live profile had confirmed voice fields and no saved visual identity facts. Eight cited paragraphs are staged privately at `/tmp/estio-kb-substo-seed/design-brand-takeaways.json`. Copy the staged folder if the release handoff needs to outlast local temporary files.

The production check `python3 /tmp/estio-kb-substo-seed/run.py` currently reports that the owner command is awaiting the canonical release. Once the migration is applied, `run.py --apply` calls the owner command for the exact Substo subject and current profile version. The script keeps connection and database diagnostics out of its output. The signed-in page, production write, and an updated paired Mac using a live model remain unverified.
