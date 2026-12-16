# Library video takeaways and progress

The Library video’s Knowledge tab offers **Find key points**. The selected text and Mac subscription appear before the action. The transcript option reads the saved transcript and any available slide text. The description option reads the description. The saved summary is separate. Key points stay with the Library video. **Add to Knowledge** still requires the separate destination and comparison flow.

The panel takes progress from the latest saved outline. It counts reading parts from the batch plan, including parts that contain both speech and slide text. It shows a part as read when a result has been stored, including an empty result. A running batch reports reading. A queue with no running batches reports waiting. The optional server wait reason explains a known Mac delay. It falls back to general waiting copy when no reason is available. The panel reports stopped parts, earlier text versions and completed reads with zero points.

The panel shows each validated point from saved parts as soon as the existing page refresh returns it. This works when parts finish out of order. The original quote stays in a keyboard-accessible disclosure. A timestamp links to the video when a YouTube ID is available. The panel shares the page’s existing refresh throttle. It checks every 3–5 seconds during reading and partial output, backs off while waiting, and stops after completion. Reload reconstructs the latest read from saved results.

An uncertain reply can be retried with the same request ID. The panel uses the existing selective retry when a current Mac read has a failed part. If a replacement read has no points yet, the open page can still show points from the previous read. This fallback is kept in the current page session. A browser reload shows the latest outline.

## Verification

- `studio/tests/video-destination-browser.test.ts` used synthetic Chrome pages at 1280 × 800 and 360 × 667. It covered input copy, keyboard activation, duplicate submission, errors and replay, 16 waiting parts, confirmed reading, an out-of-order result with a quote and timestamp, selective retry, partial and finished states, stale data and zero-point completion. It checked disclosure focus, horizontal overflow, refresh during reading, refresh stop at completion and saved progress after reload. The same run exercised the shared destination controls.
- `lib/studio/knowledge-outline.test.ts` checked outline evidence validation, command boundaries and retry consent. Scoped strict TypeScript included the Library page, the takeaway components and the browser test.
- The Chrome tests used fixture responses. Signed-in acceptance, real Mac execution and verification of the server’s wait reason are integration checks.
