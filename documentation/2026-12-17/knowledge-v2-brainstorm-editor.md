# From a video to an editable script

17 December 2026. Local candidate. The [previous live test](knowledge-v2-live-brainstorm-brief.md) ended with a brief in chat. The new flow saves the brief inside the script editor.

## How to use it

1. Open a video in Library and select Knowledge. Expand a connected concept for its steps and supporting points.
2. Select **Brainstorm with AI**. The first request uses the overview. Open **Context** to focus on one method, add direction, review recent feedback or enable web research.
3. Review the ideas below the source. Save one for later, choose a suggested answer or give typed or dictated feedback. A positive or negative vote or a left swipe requests another set. Hiding the panel lets an admitted turn finish. Idle time starts no new round.
4. Select **Use idea**. Edit the saved brief. Choose **Write script** and review the proposal before using it. The editor saves the brief and script separately.
5. Reopen this editor from Content or the video's Script tab. Use **Resume script** for the most recent linked draft. To reuse an older conversation, find the answer in Ask AI and choose **Use as brief** on a draft with an empty brief.

## Why this changed

The two earlier screens separated the conversation from writing. The new path uses the Content editor for both entry points. Ask AI opens to the right on larger screens and over the page on phones. Its settings hold provider, length, evidence and web options. Editing suggestions appear beside selected text. The global header shows Mac status for eligible Locations.

Brainstorm uses the creation agent. The browser renders validated Concept proposals, selectable replies and supported interactive cards. The old setup dialog collected text before a chat message existed. It could not respond to an individual suggestion. The new view sends feedback to the same draft. Device bookmarks store identifiers. Reviewed notes require separate admin action. A user can edit or forget a saved brand direction in this browser.

The source stays in Library until a user chooses to share it. **Save to Knowledge** offers one complete concept for Review or a separate whole-video comparison. Neither writing nor brainstorming shares a video.

## Verification and limits

- [Research and database checks](knowledge-v2-video-research.md) cover the model input, access boundaries, long replies, previous selections and retries.
- [Editor and sharing checks](knowledge-v2-script-editor.md) cover autosave, conflict handling, keyboard controls, drag reordering, exact quotes and separate destination confirmation.
- The combined suite passed 68 tests, including browser fixtures. The browser checks used local response fixtures. Dictation used a synthetic speech event.
- Earlier links with a draft open the editor. Focused citation and proposal links keep their original destination.
- A conversation creates a linked draft when its first turn starts. Start fresh starts a separate conversation on the next request. Browser bookmarks belong to the current session on that device. The four most recent votes are visible while the view stays mounted. The full answer history stays in the draft.
- A new release needs migration 20261219292000, the web change and Companion 105. The signed-in path, live suggestions and real microphone remain open. No live model call, publication or change to a shared destination ran in these checks.

## Entry points for Estio and Substo

| Entry | Updated action | Access and dependency |
| --- | --- | --- |
| Library video Knowledge | Brainstorm with AI opens below connected concepts | A creation writer needs an active read and exact quotes. Research uses the existing Assistant command. |
| Library Script and old draft links | Open the Content script editor | Follow an accessible linked record. Keep focused proposal and citation links. |
| Content draft | Edit the brief and request a script | Saving checks the record version. Writing requires subscription authorization. Archive stays in Details. |
| Source Ask AI and video Knowledge | Save to Knowledge | Eligible video only. Use either the proposal preview or the destination picker. |
| Shared header | Mac status alongside usage | A Studio-enabled Location and the current account determine readiness. |

The browser replay selected a bookmark from round one after four rounds and a reload. Resuming and switching rounds made no POST. Scoped strict TypeScript passed for 53 entries and their imports.

## Candidate build

Local commit `650e1a3f` passed `npm run build` with public release settings, test credentials and a loopback database placeholder. Build `y3jeBRzftle2MQowd9-4X` generated all 101 static pages. It registered both dynamic routes for the script brief and Mac status. The shared gate reported no competing Estio build or deployment. The build started with 24,254,869,504 free bytes. No cache cleanup was necessary.

Next reported the protobuf dynamic import, cache serialization and browser data warnings. The build skips global type validation. The separate scoped strict check passed. The final targeted replay passed all 16 chat and content tests. The production release and real model output remain unverified for this candidate.
