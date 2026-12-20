# DearBuild 2.6a3 — Preview guidance in a new Talk draft

Open **Preview guidance** in a new conversation. For a free-text question, choose Estio or Substo in the preview. For a confirmed Product subject, use its selected edition. Choose **Run preview** to read the guidance. Send remains a separate action. A preview never changes the draft, model, subject or queue.

The [private preview contract](briefing-preview-api.md) accepts up to 512 UTF-16 code units, including spaces. Talk accepts 8,000 units. For a longer message, enter a separate question in **Shorter question for preview only**. The result names the question used. The draft stays intact. Blank text, NUL and unpaired surrogates cannot start a preview.

The preview shows approved guidance by edition and shared scope. Open **Reason and citations** for the review reason and exact guidance and feedback revisions. **Product reference** shows the node revision. **Work reference** shows the job and ledger revision. Proposals stay pending. Unknown, incomplete, unverified and omitted evidence have separate messages. Release status stays unknown.

A suggestion can open Product for review. Choose **Ask or change something** on a confirmed record to attach it. **Return to draft** restores the message, model choice and editing position. An explicit preview conflict refreshes Product and requires reselection before a new preview. Send keeps its own subject checks.

An edit, edition change, selection change or closed preview invalidates the previous result. A Product rename invalidates guidance for the old record. The shared memory session closes both memory surfaces on a disabled response. A late 401 or 403 clears the workspace and drafts through the existing access boundary.

## Verification

The [offline Chrome tests](../../app/(main)/dearbuild/talk-preview.browser.test.ts) exercise 390 × 844 and 1440 × 844 viewports. They check focus, keyboard controls, advisory and explicit matching, the input limits, revised records, delayed responses and error recovery. The [Library owner test](../../app/(main)/dearbuild/library-owner.browser.test.ts) uses the real middleware and handlers with simulated Clerk and disposable PostgreSQL. It checks the accepted decision and exact citations in each edition after the rename. The previously queued question, job ledger, control row, Product records, memory journal and new draft stay intact.

The [guarded recipe](combined-checks.md) generated both Prisma 6.19.2 clients from the staged tree in a disposable copy. The script used private Prisma packages, blocked network access during generation and removed the copy on exit. The test checkout links the existing dependencies for reading. The suite used Node 26.6.0 and PostgreSQL 17.10 on private Unix sockets.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  'app/(main)/dearbuild/'*.browser.test.ts 'app/(main)/dearbuild/status.test.ts' \
  lib/auth/dearbuild-product-routing.test.ts \
  lib/build/{library-history,product-identity-page.db,product-memory-api.db,product-links-api.db,briefing-work.db,briefing-search.db,subject-discussions.db,conversations,workspace-view,product-map-identity}.test.ts
```

All **239 focused tests passed with zero skips**, including 18 new browser cases and the Library preview subtest. Strict targeted TypeScript covered the workspace, browser fixtures, memory route, middleware and focused test imports. Emit and incremental output were disabled. Git whitespace checks passed.

## Limits

The browser reads the bounded server projection. The preview can miss guidance and open work. It does not verify installed behavior or delivery. The [delivery checks](phase-2.md#next-agent-steps) and the existing owner memory switch still apply. The local checks cover simulated access, headless Chrome and disposable data. Signed-in acceptance, physical devices, screen readers and production latency remain open.
