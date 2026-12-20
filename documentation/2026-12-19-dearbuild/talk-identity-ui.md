# DearBuild 2.2c3b — Product subjects in Talk

19 December 2026 · Local branch `t3/dearbuild-talk-identity-ui` · Base `ec7a6cbbb52c3615fc0081128ae2214f10487b7e`

**Ask or change something** attaches a confirmed Product record to a new Talk draft. The composer shows the reviewed name, stable ID, exact revision and edition. The Product filter supplies a valid edition for a shared record. With both apps visible, the composer requires an edition choice before Send. **Remove subject** keeps the message and clears the attachment.

The [Product projection](product-identity-view.md) supplies the ID, revision and primary area. The message and subject are separate. Editing the message cannot change the attachment. New Talk sends the three fields in the [2.2c3a contract](talk-identity.md). Replies and general questions omit the subject. Inferred processes and unconfirmed features still open ordinary drafts.

A temporary failure keeps the draft and allows an explicit retry. A changed record or a subject conflict keeps the reviewed attachment visible and blocks its submission. **Review in Product** keeps the message and model choice in the current page. Choose **Ask or change something** on a confirmed record again to attach it, or use **Return to draft**. The browser never adopts a newer revision during a poll. A draft kept for review stays in page memory. Reload or loss of access clears it.

An empty bound plan has no Start button. A review flag or a late subject conflict hides plan Start and related individual Start controls in Needs you and Product. The old transcript and task details remain readable. The access boundary still clears the workspace and every open sheet on 401 or 403, including denial from an earlier request.

## Verification

**41 focused tests passed with zero skips.** Targeted strict TypeScript and `git diff --check` passed.

The [offline browser fixture](../../app/(main)/dearbuild/access-denial.browser.test.ts) intercepted each request. It compared exact JSON for new Talk, replies, plan Start and individual approval. The fixtures covered competing names across editions, a second same-name feature in Estio, a shared assigned process, inferred work, and legacy coverage without confirmation.

The browser cases exercised binding after text edits, explicit removal, recovery after a conflict, and retention after a temporary failure. Delayed responses tested selection replacement, archive reads and denial. Headless Chrome ran at 1440 × 844 and 390 × 844. The phone fixture checked initial focus, keyboard edition choice, Tab and Shift+Tab containment, Escape focus return, and horizontal overflow.

```sh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=spec \
  'app/(main)/dearbuild/'{access-denial.browser,status}.test.ts \
  lib/build/{product-map-identity,workspace-view,conversations}.test.ts
```

The targeted strict TypeScript check covered DearBuild workspace, Design and test entry points and their imports. It disabled emit and incremental output. The checks used Node 26.6.0 and Prisma Client 6.19.2 generated in a disposable copy. The task checkout uses the canonical dependency symlink. The checkout is registered and retained for integration.

## Remaining checks

Signed-in acceptance, physical phones, screen readers and the combined pre-write audit remain open. The browser run used synthetic responses. The reader compatibility and recovery gates in [Talk subject selection](talk-identity.md) still apply before shared writes.
