# Knowledge outline verification

Chromium fixtures at 1440 × 900 and 390 × 844 used the subject page, outline, topic rail, question cards and Ask AI dock with sample data. The checks exercised exact-topic navigation, the compact All topics view, five overview bullets, 1/2/3 with keyboard safeguards in the composer, Expand all and Collapse all, category filtering, question edit controls, section and highlighted-text context, clearing context, and an empty subject. The mobile drawer was checked for keyboard focus containment, Escape, focus return and horizontal overflow. T3 preview twice reported “Preview automation snapshot timed out after 15000ms.” The checks used Playwright with the installed Chrome browser.

- [Subject overview](desktop-overview.png)
- [Selected topic and Ask AI](desktop-selected-topic.png)
- [All topics in Headlines](desktop-all-topics.png)
- [Empty subject](empty.png)
- [Mobile topic](mobile-topic.png)
- [Mobile topic drawer](mobile-rail.png)

PostgreSQL 17 tests cover Curator and Learn discrepancy ingestion, version-scoped deduplication, owner permission, accepted or edited replacements, stale-answer rejection and evidence/audit retention. A subject chat integration test checks the selected takeaway in the model snapshot, its exclusion from the displayed message and rejection of selections from another subject. Focused TypeScript tests cover the map and verification contracts, including non-page editorial projects and rejection of unverified discrepancies.

Martin confirmed use of the existing Learn command for Substo’s Design & brand topic. Production returned nine approved takeaways, all cited, including the canonical Ask AI naming rule. The operation ran through the product’s topic and Learn commands. The separate outline release and an updated paired Mac using a live model still need acceptance.
