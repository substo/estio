# Studio point 5 — Brainstorm below video Knowledge

17 December 2026. Local implementation on base `2e082c33`. The integration owner supplies the matching agent API and server safeguards.

## Behavior

- Select **Brainstorm with AI** to start with the overview on the Mac subscription. Choose a concept in **Context** for a later round. Internet research requires an explicit selection. Reload and **Start fresh** clear it.
- Type or dictate feedback. Use a suggested reply, a vote, a left swipe or **New ideas** to request another round. A bookmark, opening Context, idle time and reading completed rounds start no work. Studio can finish an admitted turn.
- Resume restores bookmarks and votes by draft, turn and idea position. The existing browser key includes app, Location, user, source and read. Old bookmark records remain readable. Titles come from checked server replies. Up to four recent votes fit into a new message. Older votes remain visible and removable. Vote again on an earlier idea to change a reaction.
- The browser stores identifiers and votes in the resume record. This tab keeps unfinished feedback for the draft until submission or reset. **Remember on this device** saves an editable direction for that user and brand across videos. **Forget direction** removes it. Earlier messages remain in the draft.
- Admins can open Studio memory under **Context**. The editor offers exact direction and feedback inputs up to the 240-character note limit. Longer inputs need a shorter note. Composed requests, generated ideas, votes, decision excerpts and suggested replies never supply the Brainstorm note choices. Select a phrase or write a note, then choose **Save for team**. The existing memory editor supports editing, conflict review and confirmed removal.
- A retry checks the original turn ID after an uncertain send. A missing turn permits the same request again. A confirmed send retries advancement only. Newer feedback survives an older request completing. Reading a stale turn blocks its content, editor link and advancement. Other rounds and **Start fresh** remain available.

## Integration

`app/(main)/studio/_components/use-brainstorm-round.ts` marks the video command with `brainstormRound: true`. GET and advance need `turn.videoScope` with recordId, sourceId, sourceVersion, outlineId, kind, index and revision. The parent change supplies these fields, guards memory suggestions in other chat surfaces and owns server authorization. This checkout alone will reject unscoped responses.

`app/(main)/studio/_components/video-brainstorm-dialog.tsx` builds the new choice in `generate`. Pass any automatic overview concept indexes there and return them in videoScope. Both paths use `materialFor(choice)` and the same revision function. The first confirmed send emits `studio:source-draft-created` with sourceId for the linked drafts listener.

## Evidence

All 14 focused tests passed with the following command.

```sh
node_modules/.bin/tsx --test lib/studio/{brainstorm-session,brainstorm-round,video-brainstorm,creator-memory}.test.ts studio/tests/{video-synthesis-reader,creator-memory}-browser.test.ts
```

- Chrome used offline fixtures at 1280, 1024, 360 and 320 pixels. The replay covered keyboard admission, touch rejection, synthetic dictation, explicit memory confirmation, web consent, vote correction and removal, reload, stale revisions and selection of the first bookmarked idea after six rounds.
- A lost send response after admission recovered one draft. A missing turn replayed the identical send. A failed advance replayed only that advance. A user switch hid the first session. The second account had no memory action and could edit or forget its device direction. The separate memory fixture covered conflicting updates, editing, confirmed deletion and keyboard focus.
- The TypeScript compiler API reported zero syntactic or semantic diagnostics for the seven changed TypeScript entries using the project options. Git whitespace validation passed. Node emitted the existing module.register deprecation warning.

No live service, database, model, physical microphone, build, full typecheck, push or deployment ran. Signed-in acceptance, real suggestion quality and the combined server contract remain for integration.
