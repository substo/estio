# DearBuild access denial in the browser

19 December 2026 · P2.2 of the [project isolation audit](project-isolation-audit.md) · base `cb67b22e45bc0e017a87aa271e3f94c0498cfb5c`

A 401 or 403 from the DearBuild API ends access for the current page. The shared client boundary checks the status before reading the response body. It aborts outstanding requests and unmounts the workspace, its sheets, and its open details. Unmounting stops the snapshot and Talk timers. The request and response guards also block a poll or callback that runs before React finishes unmounting. A denial takes priority even when a newer request has already succeeded.

The denial state keeps the DearBuild navigation and focuses **Reload DearBuild**. The button loads a new document at the same address. The existing page and API checks decide access on the new load.

The boundary covers snapshot refresh, workspace commands, Talk transcript reads and sends, task conversation opens, Playbook documents, and job review files. The separate Design page uses it for **Record Form for this project**. Ordinary network and server failures keep the existing refresh warning and the last successful snapshot. An open Talk transcript also stays visible on a temporary read failure.

## Verification

```sh
node --import tsx --test --test-concurrency=1 --test-reporter=spec \
  'app/(main)/dearbuild/'{access-denial.browser,status}.test.ts
```

All 15 focused tests passed with zero skips. The browser cases run the real React views and Form styles in local headless Chrome. They use mocked responses and a stub for the Design router. The fixture blocks requests outside its own assets.

- A populated workspace showed feature, job, memory, and Talk data before denial. An older 403 cleared them after a newer success. Another pending success arrived after denial and left the page clear.
- A 401 removed an open archived transcript after a 500 had left it visible. Other cases denied a Talk reply, a task conversation open, a queue command, a Playbook document, a review file, and the Design command.
- A pending new Talk send finished after denial. It made no follow-up request and left the sheet closed. The snapshot tests covered HTTP 500, network failure, and a successful retry.
- The 390 × 844 phone fixture verified keyboard opening, Escape focus return, focus on the reload button, and no horizontal overflow in the denial state. Keyboard reload started a fresh document and displayed an allowed empty snapshot. The other cases used a 1440 × 844 viewport.

Strict targeted TypeScript passed for DearBuild page, client, and test entry points and their imports. The check used a private Prisma Client 6.19.2 generated in scratch from the candidate schema. `git diff --check` passed.

The fixture verifies browser behavior after an explicit HTTP denial. Signed-in route and sign-in acceptance, real mobile browsers, and screen-reader output remain unverified. The run used no live app, shared database, credentials, worker, or external service. No full build or deployment ran.
