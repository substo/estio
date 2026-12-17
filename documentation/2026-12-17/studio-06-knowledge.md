# Choosing video Knowledge from Ask AI

17 December 2026. Local implementation for point 6.

## Behavior

Open **Save to Knowledge** from Ask AI or the video Knowledge tab. Type or dictate what to reuse, or choose a saved concept directly. **Use my Ask AI draft** copies an unsent message when the assistant supplies one for this Location and source. The draft stays editable.

Studio compares words in the request with the current choices and their saved content. It shows matching options first and asks which one to use. It keeps all choices available on a tie or a miss. This is local word matching. It cannot infer all paraphrases. Studio makes no model request to rank the options.

A step or condition points to the original parent concept. Choose a destination to preview the complete concept, ordered steps, details and source quotes. **Send to Review** submits only the original selection, preview token and request ID. The request keeps the existing video links. **Whole video** uses the separate destination picker. It shows the path and review rules before confirmation. Automatic subjects can apply eligible changes.

Changing the Location, record, outline or synthesis resets the dialog. The existing permission gates, preview checks and mutation handlers remain in place. The guide stores no request in browser storage. When there is no current synthesis, the dialog explains how to prepare concepts and offers the whole video.

## Integration handoff

The existing selection with a title and step count still works. For full matching, keep the current eligibility checks in `app/(main)/studio/(tenant)/library/[recordId]/page.tsx` and pass `concepts: organized.concepts` in the selection. Only send the current organized concepts, in their original order.

In `app/(main)/studio/_components/source-assistant.tsx`, import `VideoKnowledgeDraft` from `./video-knowledge-guide`. Wrap the existing action where the source composer owns the draft.

```tsx
<VideoKnowledgeDraft.Provider value={{ locationId, recordId: sourceId, text }}>
  {knowledgeActions}
</VideoKnowledgeDraft.Provider>
```

The parent owns those two edits and shared progress documentation. The browser fixture exercises the integration with synthetic inputs.

## Local evidence

All 10 tests passed on the final code.

```sh
npx tsx --test --test-concurrency=1 lib/studio/{video-knowledge-scope,video-synthesis}.test.ts studio/tests/video-{destination,remember,synthesis-reader}-browser.test.ts
```

- The scope tests cover short titles, Unicode, matching conditions and steps, ties, missing concepts, and whole-video requests.
- The offline destination fixture exercises the guide at 1280 × 800 and 360 × 667. It checks opt-in draft reuse, synthetic dictation, keyboard focus, scope changes, input clearing, Location changes and a replacement read. The fixture checks the original index, the separate whole-video confirmation and zero writes before confirmation.
- The direct preview fixture covers 320, 360 and 1280 px. It checks the ordered method, supporting condition, exact quotes, retry identity, private access, and the Review link.
- The synthesis reader fixture covers 320, 360, 1024 and 1280 px.

No signed-in session, live microphone, provider, production data or deployment was used. The browser fixtures simulate server actions. They do not establish live authorization or provider behavior.
