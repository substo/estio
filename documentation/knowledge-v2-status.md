# Knowledge v2 delivery report

**15 December 2026 · Live for internal use · Final acceptance open**

All seven phases have code in production. Paste, Ask AI, correction, Undo and saved citations have passed live tests. The scheduled conversation import has failed on the first exchange. The latest Mac fix still needs a successful live run. I would use Knowledge for reviewed work now. I would keep public launch and unattended conversation learning open.

[Open Studio → Knowledge](https://substo.com/studio/knowledge) · [Open the Harbour Library test](https://substo.com/studio/knowledge/subjects/e52c2ec4-b38f-4005-a127-cec81404955a) · [Detailed tracker](knowledge-v2-progress.md) · [Original acceptance tests](knowledge-v2-architecture.md#phase-1--prove-the-learning-loop)

## Reader and cleanup update

**The latest eight page changes are local.** The live Harbour Library subject still has no whole-subject removal action. No test subject or file was deleted in production.

- **Reader.** All three reading levels exist. The switch updated the address but did not redraw the text. Switching topics left previous controls on screen. The [browser regression](2026-12-15/knowledge-v2-page-audit.md#independent-browser-regression) now shows one button pair after repeated navigation at four widths.
- **Remove subject.** The subject list and the subject page now offer a preview in the candidate. A [populated disposable subject](2026-12-15/knowledge-subject-bin-verification.md) passed Bin, restore, 30-day expiry and Delete forever. The [attachment tests](2026-12-15/knowledge-subject-owned-files-verification.md) verified that shared files survive and deletion retries unfinished work. These tests used synthetic storage. Restore recovered saved evidence after a Library original was removed. It left the original removed and watches paused.
- **Five improvements.** The candidate adds confirmed empty-topic removal, independent Library unlinking and search across subjects, topics and Statement text. All takeaways opens all permitted results. Learning dates identify the source and omit the misleading “Never learned” label.
- **Release blocked by the Harbour Library preview.** The first preview identified completed summaries and earlier actions. The [updated candidate](2026-12-15/knowledge-v2-subject-release-checks.md#work-history-candidate) passed the full build and the expanded disposable tests. The real preview still exceeded the 10-second limit after the [first optimization](2026-12-15/knowledge-v2-subject-release-checks.md#populated-location-performance). No action was confirmed. After rollback, all 432 saved quotes matched.

## What I checked today

- **Signed-in Substo.** I opened Knowledge and selected Harbour Library. The page showed Ask AI, 18 numbered links to six evidence addresses and one pending proposal. I opened Loans and followed a citation to revision 2. The saved quote confirmed sixteen days. I left Review unchanged.
- **Production.** Estio health passed. The manifest, public HTML, version endpoint, Substo sign-in page and canonical build ID agreed on `QXpKZji99Tf08tWj_xzZz`. The green web process, Studio worker, scraper and viewing relay were online. All 33 rollout migration checksums matched. No migration was pending or unfinished.
- **Release history.** I verified that web commit `a023f872` contains the seven phase releases listed below. The paired Substo Mac runs [Companion 93](2026-12-15/knowledge-v2-companion-93-release.md) from `ae735daa`. Its fresh heartbeat showed processing enabled, Setup 14 and local E5. Estio has no paired Mac. The last update changed Mac execution and required no web deployment.
- **Evidence.** All **432 of 432** production citation snapshots matched their saved quotes. This checks exact text. Whether each quote supports its claim requires a separate evaluation.

## Results against the seven goals

Earlier live results identify the actual workflows tested. Disposable tests used synthetic sources or simulated interruptions. I did not repeat destructive actions or start paid work for this report.

| Goal and web release | What passed | What remains |
|---|---|---|
| 1. Learn and revise facts · `59418892` | [Live gate passed](2026-12-13/knowledge-v2-phase1-acceptance-run-4.md). Ten facts stayed ten after a repeat and a paraphrase. Two new facts raised the count to twelve. Correction, Undo, conflict review and Ask first passed. | The core gate is closed. Broader screen checks are tracked below. |
| 2. Read, ask and review · `da9a59c1` | [Six live questions](2026-12-14/knowledge-v2-phase2-acceptance-run-3.md) followed the correction from twelve to sixteen days. The affected summaries updated. The old citation survived removal of its original. [Signed-in Back navigation](2026-12-15/knowledge-v2-companion-92-live.md#signed-in-citation-return) passed all six desktop and mobile cases. | Verify multi-item Review, multiple categories and dark mode together while signed in. Cross-Location isolation passed with disposable accounts. |
| 3. Run reliably and control spending · `d8b977ff` | Live device startup and budget enforcement worked. [Recovery tests](2026-12-14/knowledge-v2-phase3-recovery-verification.md) recovered all 14 sections from 3,300 numbered records without duplicate changes. | Verify a physical sleep, disconnect and restart during work. Live local-model generation and provider reordering remain unverified. |
| 4. Learn from Library and websites · `cbd5aa7d` | [Disposable imports](2026-12-14/knowledge-v2-phase4-external-sources.md) handled repeated videos, new items, feed changes and timestamp citations. | No approved live channel was used. Long slide processing and automatic recovery still need live confirmation. |
| 5. Learn software projects · `7448ae80` | [Disposable project tests](2026-12-15/knowledge-v2-final-source-readers.md) ranked the expected Statement first for all five searches. Code and conversation evidence reopened at the saved revisions. | **Live conversation import failed.** Real repository learning was excluded by the agreed disposable-source scope. |
| 6. Maintain subjects · `9812e357` | [Overlap tests](2026-12-14/knowledge-v2-phase6-overlap.md) covered 120 pastes and 60 Statements. [Large-outline tests](2026-12-14/knowledge-v2-phase6-maintenance-sections.md) covered 78 topics. | Observe organization, saved links, preferences and reversals over several days. Independently score the [quality cases](2026-12-14/knowledge-v2-phase6-quality.md). |
| 7. Use Knowledge across the product · `c90703db` | Disposable tests covered [video outlines](2026-12-14/knowledge-v2-phase7-subject-creation.md), [staff CRM lookup](2026-12-14/knowledge-v2-phase7-crm-lookup.md) and [approved Website snapshots](2026-12-14/knowledge-v2-phase7-website-publication.md). Private edits left the approved page unchanged. | Live draft creation and signed-in CRM use still need acceptance. No Knowledge page was published in production. |

## Why the releases repeated

The [initial combined rollout](2026-12-15/knowledge-v2-production-rollout.md) exposed a worker startup issue. The live watch then exposed separate problems with device compatibility, saving revisions and cumulative model usage. Signed-in tests also found broken links and mobile layout issues. Individual release reports obscured the overall result.

The latest [live comparison](2026-12-15/knowledge-v2-companion-92-live.md#automatic-comparison) used 135,595 tokens against a 96,000-token limit. The collector read two turns. The comparison saved no changes and left the position intact. **All 33 original turns are still waiting.** The attempt had zero paid allowance. [Companion 93 estimated 86,087 tokens](2026-12-15/knowledge-v2-companion-93-scheduled-comparison.md) in a simulation. That estimate cannot establish a live pass.

## What will close acceptance

1. **Verify the existing watch.** It becomes eligible on 16 December at 04:07 Cyprus time. The read-only check is scheduled for 04:23. Confirm all 33 turns in order, no duplicate writes, exact evidence, Ask first and zero paid calls. Record partial progress separately.
2. **Close the remaining acceptance checks** in the table under the [agreed test scope](2026-12-14/knowledge-v2-release-acceptance.md). The [quality targets](knowledge-v2-architecture.md#17-how-i-would-measure-quality) for duplicate detection, claim support and planned versus implemented features remain unproven across the full evaluation set.
3. **Keep privacy erasure off** until separate approval and [recovery verification](knowledge-erasure-recovery.md). Ordinary source removal preserves citations. It does not erase every copy.

This report tracks acceptance against the original goals. The detailed tracker keeps the build and deployment history.
