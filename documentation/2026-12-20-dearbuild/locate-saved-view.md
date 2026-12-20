# DearBuild 3.5d3 · Locate in Library from Saved comments

The [owner view](../../app/(main)/dearbuild/saved-comments.tsx) accepts an optional `savedPin` capability. The production Workspace calls Saved comments without this capability. That path has no Locate control, picker import or extra request.

An authorized caller supplies the existing `savedPinSession` and its live host signal for the full DearBuild document. Create the session outside the dialog. Keep the two host subscriptions active. Follow the [3.5d2 handoff](locate-saved-pin.md) before connecting any caller.

## Owner flow

1. Open **Saved comments** and select the original. The Locate controls appear after the owner read validates the original and its requested ID.
2. Wait for **Locate in Library** to become available. Click it or use Enter or Space. The button uses one prepared attempt.
3. Check the Library tab for the result. A sent message confirms transfer only. The Library makes its own placement and display checks.
4. Use **Prepare a new attempt** to try again. A new attempt disposes of the previous one. Loss of the authorized document ends the action.

A page comment covers the full Library page. A region comment describes a past area with an unknown current position. If the saved control needs reattachment, the message follows that original when the dialog closes and reopens. The session keeps this result in memory. A new document must independently authorize and read the original. [Placement rules](reopen-placement.md)

The [Locate controls](../../app/(main)/dearbuild/locate-saved-comment.tsx) keep the selected original, its goal, private IDs, filing drafts and retry state in DearBuild. Preparing or locating starts no work and writes no comment or placement. The existing transport alone handles the Library handoff.

When Locate uses its button, focus moves to its status. Tab reaches the next available control. A response leaves focus alone when the owner has moved to the filing editor. Back returns focus to the selected comment row. Escape and Close return focus to Saved comments. Refresh, dismissal, a selection change, owner loss and unmount dispose of the attempt.

## Offline verification

Run `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck nice -n 18 zsh -f <script>` for the focused check. Work in a private scratch copy and link the existing canonical dependencies for reads. Keep scratch output and Chrome's temporary profile in that copy. Remove the copy when finished.

Run strict TypeScript with no emit or incremental output. Use the actual dependency graph and collect diagnostics for the DearBuild UI and targeted tests, Form, and the three browser transfer modules. The shared generated Prisma client predates this branch's server schema. Declaring the server graph as part of the compilation reports those schema mismatches.

Set `globalThis.fetch` to reject external requests in Node. Add `--disable-gpu`, `--disable-component-update`, `--host-resolver-rules=MAP * ~NOTFOUND` and `--no-proxy-server` to Chrome in the scratch copy. Run the four browser suites with one test process at a time.

```zsh
node --require ./offline.cjs --import tsx --test --test-concurrency=1 \
  'app/(main)/dearbuild/'{locate-saved-comment,saved-comments,review-note-features-view,review-note-filing}.browser.test.ts
```

The [offline Chrome suite](../../app/(main)/dearbuild/locate-saved-comment.browser.test.ts) mounts the actual Saved comments, Form and Product memory views with a controlled capability. It checks desktop and mobile layouts, trusted native click dispatch, delayed preparations, obsolete results, focus, access denial and reattachment. The transport and receiver have separate [3.5d2 coverage](locate-saved-pin.md#local-results).

All 47 tests passed with zero failures and zero skips. They include seven Locate cases. The run used Chrome 159.0.8154.108 at 1440 × 844 and 390 × 844 with Node 26.6.0. Strict targeted TypeScript 5.9.3 passed for 52 files. Git whitespace checks passed. The checked tree before this results entry was `c63423cb84611cb604341f165c16d0fc16fd36da`.

The fixture uses synthetic originals and a controlled transfer result. This run covers the owner UI and leaves live authorization, Library display, physical touch, assistive technology and other browser engines open. The scratch copy was removed. Dependencies were read in place.

## Combined verification

Local candidate `6e1da60f` includes the owner view from `76764028`. All 115 combined tests passed. The [capture and reopen journey](capture-reopen.md) joined the candidate at `a18ba048` from `e0bf1768`.

The shared generated client lacked 16 candidate models. The combined check used a private archive and validated and generated both Prisma clients there. The existing `SetNull` warning remains. No shared dependencies changed. Strict TypeScript found six errors in the unchanged design test. Its fixtures inferred a narrower type than the worker state. Commit `cb8e77f6` supplied the helper's input type and checked the returned memory in the test. Application behavior stayed unchanged.

At `cb8e77f6`, strict TypeScript passed across 382 DearBuild and Form inputs with a 3 GiB heap limit for the compiler process. All 120 tests passed with zero skips. The run covered the four owner suites above, the filing, comparison and filed comment journeys, and the three browser journeys for capture, reserved picking and saved pins. It also checked the design system, history API, note history, note contract and serving evidence.

In the reserved picker test, one browser request reached the handler twice after the reply was lost. Explicit retry recovered the original receipt. The separate capture and reopen test recorded one Save and recovered the marker after a rename. Both used disposable PostgreSQL and simulated authorization. The production workspace supplies no Locate session.
