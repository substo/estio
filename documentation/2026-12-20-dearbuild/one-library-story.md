# DearBuild 3.5f7 · One Library history

The [offline test](../../app/(main)/dearbuild/one-library-story.browser.test.ts) uses one disposable PostgreSQL database and one synthetic Estio owner. It starts with a scanned Library page and a confirmed **Add source** feature for both editions. It seeds no comment, filing or Product memory.

1. Chrome opens the reserved Library view at 1280 × 844. The owner selects **Add source**, enters a private comment and goal, saves once and ends Review. **Saved comments** shows the exact original.
2. The owner confirms **Import video** and keeps **Add source** as an alias. The filing handler receives the saved event ID and the selected feature at revision 2. Filing revision 1 starts no work.
3. The owner writes new project feedback, a rule and reasons. The sharing preview shows the Estio audience and exact wording. Confirmation records the feedback and a pending decision. A separate review preview leaves both editions without approved guidance. Only explicit acceptance publishes the rule and review reason.
4. In a fresh lookup-only Workspace at 390 × 844, the owner asks “What should happen if I add the same video URL twice?” Estio suggests **Import video** and recommends reuse with human notes intact. Substo has no approved rule in this fixture. It returns a weak match. Neither preview selects a product.
5. The owner returns to Estio and selects **Add source** by alias. The question stays in place. The two citations open the accepted decision at revision 2 and its original project feedback at revision 1. Substo receives no Estio guidance.

The test follows the event through the filing, consent, draft, review receipt and cited history. It checks the briefing and its prompt before and after acceptance. It checks for unchanged queue controls and no tasks, conversations or routing activity. It compares all public, admission and guidance evidence rows across lookup.

## Reproduce

Stage the test changes first. Run from the checkout root on macOS with local Chrome, Node 26 and PostgreSQL 17.

```sh
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run typecheck nice -n 15 python3 tests/dearbuild-review-runtime/run.py --library-story
git diff --cached --check
```

The [runner](../../tests/dearbuild-review-runtime/run.py) archives the index and checks private Prisma paths before validation and generation. It runs focused strict TypeScript and the story with the [capture](capture-reopen.md), [guidance](guidance-owner-journey.md) and [lookup](owner-lookup-journey.md) regressions. Require zero failures and zero skips.

## Browser verification on 26 December

One owner used the desktop controls to rename the feature and retain its alias. At 390 px, the owner opened **Saved comments → Review filing**, selected **Import video** and confirmed the request. A fresh visit showed the same original in **Product → Filed comments**.

The owner reopened the original and selected **Project guidance → Write project submission**. The project fields started empty. After **Preview submission → Share with project**, a separate visit found no accepted guidance for the question, even with the feature selected.

The owner chose **Review proposal → Accept proposal**, entered the review reason and previewed the review. The agent briefing still had no accepted guidance. Only **Confirm acceptance** changed it. A fresh phone view opened both Estio citations. Substo showed neither record. The separate first prompt contained the rule and both references. It excluded private text and draft identifiers.

## Earlier question-first verification

Code tree `7780050943daff685adf629b73298a1b69341369` passed strict targeted TypeScript and all 11 tests in `--library-story` with zero skips. Before approval, the unselected question returned `review / weak`. After approval, the Estio preview cited both records from this story. Search ignored the private comment, goal, filing outcome, project feedback and review reason. The ten Workspace reads changed no rows. The queue stayed paused.

The [restored Library check](owner-question-first-journey.md) covers separate accepted rules in both editions.

## Earlier local result

Staged code tree `332652d8266ecf5d507a3401244375d3b73447a2` passed **9 tests with zero failures and zero skips**. Focused strict TypeScript and Git whitespace checks passed. Only this record followed. The story stored one original, one filing, one consent, three memory events and one guidance review. The eight Workspace reads changed no rows. The queue stayed paused.

The run used Node 26.6.0, Chrome 159.0.8154.108, PostgreSQL 17.10 and TypeScript 5.9.3. Prisma 6.19.2 retained the existing required-field `SetNull` warning. Node reported the `module.register()` deprecation.

## Limits

Keep live Review disabled. The [browser visibility decision](capture-boundary.md) remains open. The capture fixture fixes the keyboard placement, editor UUID and prose before launch. Its independent synthetic reader uses the expected digest and successful Exchange. This cannot prove what a live reviewer saw.

Chrome uses a loopback proxy for capture. The fixture sends intercepted Workspace requests to the real middleware and handlers in process. Direct probes check permissions, excluded search terms, database state and the agent briefing. They do not perform the owner’s filing, sharing or approval. Clerk, host, Location, launch and release evidence are synthetic. Sharing, approval, proof and operator access use separate database logins. This excludes live sign-in, Caddy, agents, providers, delivery, a full build and deployment.

## Earlier combined verification

Local candidate `9f60260d` passed the same nine tests with zero skips. Focused strict TypeScript and Git checks passed. The run included the current-name search and explicit product selection changes. The single-comment test used an approved alias to select the feature. It did not test a question without a selection or send a prompt to a live agent.
