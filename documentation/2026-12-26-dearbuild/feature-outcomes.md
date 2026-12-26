# Feature outcomes and settled thread history

Local implementation for the [DearBuild plan](../dearbuild-implementation-plan.md#phase-2--permanent-memory-and-a-first-useful-agent-briefing). See the [signed-in verification](completion-review.md) for the production results.

## Owner workflow

1. Open **Work → Settled thread history** after the web release and the Mac relay update.
2. Select **Analyze settled threads** once. Review the progress counts in this section. The relay continues after the tab closes.
3. Select **Pause history analysis** to stop new historical jobs. An active analysis can finish. Resume from the saved checkpoint.
4. Open an analyzed item in Work. Select **View outcomes in Product**. The link uses the source identifier, even when titles match.
5. Search **Product** by topic, page, feature, or provider. Open **Sources and history** to inspect citations. Select **Pages & backend** to follow the static source paths.
6. Ask a new question in DearBuild. The server checks authorization and retrieves relevant reports again at delivery.

## Acceptance record

The local candidate `2f8db0a5a` passed 74 focused checks and two compiled tests with zero skips. Scoped TypeScript, Prisma validation and relay bundling passed. The isolated production build verified that the server and agent use the same source graph. The build skips repository-wide type validation and reported the existing protobuf dependency warning.

The Work release description passed 23 release history checks separately. These results cover synthetic conversations and local databases. No live model or historical import ran.

| Outcome | Local evidence | Production check |
| --- | --- | --- |
| Identify a feature and its pages | [Extraction](../../scripts/build/thread-knowledge.test.ts) checks catalog IDs, new features, source positions and invented routes. | Check the account approval and notification topics produced by the installed relay. |
| Keep the current outcome | [Reconciliation](../../lib/build/thread-recall.test.ts) tests reverse import order, conflicting choices, missing dates, and a 21-statement legacy source. | Search for a retired choice. Check its current replacement and earlier evidence. |
| Connect Product and Work | [Phone and desktop tests](../../app/%28main%29/dearbuild/feature-outcomes.browser.test.ts) cover exact Work links, editions, renamed features and denial. [Source tests](../../lib/build/outcome-architecture.test.ts) follow actual access and notification pages to the data layer. | Check graph links in the deployed owner view. |
| Inform the next agent | [Delivery journey](../../app/%28main%29/dearbuild/outcome-delivery.browser.test.ts) uses synthetic model output, real handlers and disposable PostgreSQL. The browser, fresh question and new plan receive the same correction. | Check a new authorized request after automatic analysis. |
| Resume older work | [History journey](../../app/%28main%29/dearbuild/thread-history.browser.test.ts) covers owner consent, 56 roots, pause, replay, recovery, removal and stale evidence. | Verify inventory completion and pending and failed counts separately. |

## How a report links to a feature

Open **Product** and search for a topic. For a discovery, choose **All topics for** the feature to see related work across threads. Use **Back to matching topics** to restore the search. Open **Pages & backend** to inspect source paths. In **Work → Context for new T3 chats**, preview the same topic and edition.

DearBuild matches each report to one eligible owner record by ID or by an exact name in the same area. It checks confirmed aliases and previously confirmed names after renames. Two matching records leave the name unresolved. The current reader, Product, Ask AI and plans use the same matching logic. This lookup runs on existing summaries without a new analysis or any writes. Older browser versions keep their previous response format until reloaded.

**Page linked** means that the feature name matches a unique heading in this build. The report must also identify that screen or its exact route. Multiple pages, conflicting headings and parameterized routes do not establish this link. A page link does not confirm a product, approve a rule or grant another edition access. The automatic link can change when a later build changes the page. A product record retains its permanent ID.

The phone and desktop checks used disposable PostgreSQL and synthetic reports. They covered a corrected choice, late import, ambiguous alias, access revocation and the exact brief delivered to a new question, a plan and a connected project reader. Authorized release acceptance remains separate.

## How updates work

The Mac reads eligible project messages. It removes some sensitive text, then sends selected excerpts to Sol 6.2 low using the local ChatGPT subscription. Redaction is partial. Automatic history processing can use many model calls. Each thread analysis requests a maximum of eight outcomes. Long conversations can have partial coverage. Failed model calls require explicit recovery.

The relay receives a short list of earlier area, feature and topic labels for the same owner and scope. The model uses the labels to name related work. The server stores private analysis and previous versions. It removes associated versions when the owner removes tracking. The original conversation stays in T3.

Product groups outcomes by scope, permanent catalog ID or normalized area and feature, and topic. Discovered names have no confirmed ID. Different wording can still split a subject. Model reports never approve Playbook rules. Only explicit replacement evidence with a later source position or comparable source date retires a choice. Conflicting values require review. The date of import has no authority. A related source awaiting refresh can suspend an earlier result.

The web build indexes literal page paths, unique headings, dependencies and declared database tables. Source links show possible connections. A reported release still requires independent confirmation. The agent receives bounded paragraphs and source citations. Long legacy histories await reanalysis. The owner message and approved rules keep priority.

## Long conversations · local relay check on 27 December 2026

The [relay](../../scripts/build/thread-knowledge.ts) uses one analysis request with a 64,000-byte input limit. It prioritizes the first request, latest owner instruction and latest completed response. When the history cannot fit, it keeps up to 24 recent owner messages alongside the last 100 messages and the priority messages. It keeps both ends of shortened text. It limits optional naming hints to 8,000 bytes. Counts still cover all eligible messages. Partial evidence can omit a condition or correction. T3 can truncate text before the relay receives it.

The [browser journey](../../app/%28main%29/dearbuild/outcome-delivery.browser.test.ts) reproduced a missing final report in a 603-message conversation. The relay supplied both the owner correction and the final reported change after the fix. Product, a fresh question and a fresh plan used the replacement after an earlier report arrived. The [longer check](../../scripts/build/thread-knowledge.test.ts) exercised 2,601 messages with multilingual text and verified the retained positions, source dates and one-call limit.

These checks used synthetic messages and a simulated model. They verify the model input and the treatment of its response. A model can still misinterpret a condition. An installed update affects future analyses. It does not rewrite saved history or expand an edition's access.

## History limits and operation

Apply the history migration before upgrading the web app. Verify idle state before switching the Mac relay. Consent defaults to off and binds to the account and project membership. The previous relay cannot claim a history scan. Leave Library saves and other runtime grants unchanged.

An authorized relay checks one inventory page of up to 100 entries per idle scan. It repeats completed passes to catch moved entries. The checked count covers inventory entries on the first pass. The linked count covers imported historical roots. Analysis can continue after scanning finishes. Pause before replacing a relay and wait for claimed work to finish.

Eligible sources are user-created top-level T3 conversations in the linked project. The scan omits archived, read-only, protected, active and explicitly removed items. It does not import child conversations or agent-created DearBuild chats as external work. It never issues a settlement or reopen operation. The existing organization controls cover 50 tracked roots and 30 app chats. Historical recall extends beyond that window.

When all 50 tracking slots are full, an enabled history scan can make room for a new project thread. The live scan, history page and saved detail must agree that an automatically linked project thread has settled. DearBuild moves only as many completed threads as needed. It keeps notes, outcomes and citations in Work. The history count includes these threads. Live organization actions are available only inside the scan window.

If history is paused or all slots contain protected, busy, blocked, unprocessed or review work, automatic linking waits. A later scan can link a new thread if it remains in the recent discovery window. Use **Find older T3 thread** for an older open conversation after a slot becomes available.

A separately started T3 conversation does not automatically receive a DearBuild prompt. The checks here cover requests that DearBuild delivers through its own relay.
