# Prepare Library feedback in DearBuild

1. Open **DearBuild → Home** in Estio. Select **Pick a Library control to change**.
2. Select an outlined control, **Whole page**, or **Pick an area**. For an area, choose one of nine visible regions.
3. Check the reviewer-reported target. Under **Product context**, select the feature and revision that match the change. Use **No feature** when the change applies to the whole page.
4. Choose **Use selected target**. Describe the change in the draft. Check the feature chip and **Review plan** before choosing **Create plan**.

The original tab keeps its draft. The new tab carries only a fixed target code in the URL fragment. It carries no screenshot, record, search text or page data. Region names describe the visible screen when selected. A region cannot identify a specific record after scrolling.

The [picker](../../app/%28main%29/studio/_components/library-plan-picker.tsx) requires the existing Estio Studio access and DearBuild owner checks. The [selection card](../../app/%28main%29/dearbuild/library-target-draft.tsx) offers confirmed shared Studio features by their existing Library, import and search IDs. It never infers a feature from a name. The task request binds the selected ID and revision through the normal owner API. A draft grants no authority to save a comment, edit the feature, send a task, or approve a deployment.

## Local check

The [Chrome journey](../../app/%28main%29/dearbuild/library-plan-picker.browser.test.ts) opens the actual new tab from Home at 390 and 1440 pixels. It uses a synthetic Studio page with private example text, the actual picker and DearBuild UI, local API handlers, simulated identity and disposable PostgreSQL. The phone journey leaves a draft unsent. The desktop journey checks the persisted Product ID, revision and outgoing planner prompt. It starts no model. Live Library saves and the separate private review service remain off.
