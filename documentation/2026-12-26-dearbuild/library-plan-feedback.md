# Prepare Library feedback in DearBuild

1. Open **DearBuild → Home** in Estio. Select **Pick a Library control to change**.
2. Select an outlined control, **Whole page**, or **Pick an area**. For an area, choose one of nine visible regions.
3. Check the reviewer-reported target. Under **Product context**, select the feature and revision that match the change. Use **No feature** when the change applies to the whole page.
4. For a selected feature, choose **Check decisions and work**. Check approved rules, reported outcomes and open Ask AI tasks.
5. Open **Reason and citations**. Select the cited revision. Choose **Close history** to return to the citation.
6. Choose **Use selected target**. Describe the change in the draft. Check the feature chip and **Review plan** before choosing **Create plan**.

Changing the feature clears the previous review. Opening Chats and returning Home retains the selected ID and revision. Open the review again to read current guidance. If the feature changed, choose it again. When the Mac relay is offline, you can still check guidance and prepare a draft. Sending waits for a new connection check and your action.

The original tab keeps its draft. The new tab carries only a fixed target code in the URL fragment. It carries no screenshot, record, search text or page data. Region names describe the visible screen when selected. A region cannot identify a specific record after scrolling.

The [picker](../../app/%28main%29/studio/_components/library-plan-picker.tsx) requires the existing Estio Studio access and DearBuild owner checks. The [selection card](../../app/%28main%29/dearbuild/library-target-draft.tsx) offers confirmed shared Studio features by their existing Library, import and search IDs. It never infers a feature from a name. The task request binds the selected ID and revision through the normal owner API. A draft grants no authority to save a comment, edit the feature, send a task, or approve a deployment.

## Continue a recent Ask only chat · local change

1. Pick a Library target and choose **Product context**.
2. Expand **Continue a recent chat**. DearBuild lists recent Estio questions for the same feature and revision. It omits tasks, pending replies and questions waiting for input.
3. Open a chat. Read the previous answer. Choose **Add target to reply**. This inserts only the fixed reviewer-reported heading. Finish an existing reply first.
4. Type the question below the heading. Select **Send reply** to ask the same T3 conversation. Check the reply in **Chats**. Select **Find in Library** beside it to see the current target.

Opening a chat does not submit the target. An unsent Home question stays on Home. If the feature changed or the conversation cannot take another reply, return Home and check the current feature. **Use selected target** still prepares a separate Review plan.

This path uses the existing Ask only conversation and its access checks. It does not file a saved comment, post to an external T3 discussion, or authorize implementation.

## Find the reported target again

1. Open a Library draft on Home or its original Estio conversation in Chats.
2. Select **Find in Library**. The preview opens the current Library in a separate tab.
3. Check the outline. Use **Exit preview** or Escape to open the normal Library. Close the tab to return to DearBuild.

The link uses only the exact reviewer-reported heading on the first line. Editing or removing that heading can remove the link. A typed heading can also produce a link. It gives no proof of a selection, release or account. The server still checks Studio and DearBuild access.

The preview requires one visible, enabled control with the expected placement and version. If that check fails, it shows no control outline. A region identifies a section of the current viewport. A page target refers to the current Library. Neither restores earlier page content.

The composer blocks a reported Estio target after a change to Substo. Select Estio again or remove the heading. The preview creates no saved Library comment and starts no task.

## Local check

The [reply journey](../../app/%28main%29/dearbuild/library-chat-reply.browser.test.ts) opens the picker from Home at 390 pixels. It selects a control, changes the feature, opens the matching conversation and submits one reply. The test checks the prior T3 thread and run, Product revision, outbound prompt and database count. It reloads Chats and verifies the outline on the original control. A simulated relay handles the request. No live model runs.

The [Chrome journey](../../app/%28main%29/dearbuild/library-plan-picker.browser.test.ts) opens the actual new tab from Home at 390 and 1440 pixels. It uses a synthetic Studio page with private example text, the actual picker and DearBuild UI, local API handlers, simulated identity and disposable PostgreSQL. The phone journey leaves a draft unsent. The desktop journey checks the stored Product ID, revision and outgoing planner prompt. It opens the linked task, returns Home and checks the unsent draft and the task count. It starts no model. Live Library saves and the separate private review service remain off.


The [offline check](../../app/%28main%29/dearbuild/library-plan-context.browser.test.ts) delays responses during selection changes. It checks that an old reply cannot change the draft. A late access denial closes the private view. The test reconnects the Mac and verifies that the prepared request stays unsent.
