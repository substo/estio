# DearBuild 1.4 local acceptance

The task branch started from the reviewed local candidate `0ad2054d476c822d637c847b77f77abdf3db08e5`. It includes tasks 1.1, 1.2, 1.3 and 1.6a.

## Status rules

| Reading | Rule |
| --- | --- |
| Execution queue | Read `paused` from the last successful refresh. After a queue command, read the state again before showing it. A failed refresh shows an unconfirmed state and hides the queue action until the next successful read. |
| Mac worker heartbeat | Show recent contact for a valid `lastSeenAt` under two minutes old. Expire the label on the page even before the next refresh. |
| Repository inventory | Show the last successful reconciliation time and revision from `scannedAt` and `head`. Mark the report old at 24 hours. An unchanged scan can leave the prior reconciliation time in place. |
| Needs you | Show a paused queue when approved tasks are waiting. Show missing recent contact when there is pending work that depends on the worker. |

Settings holds heartbeat, inventory and reported subscription usage. A queue pause blocks new claims. A paused queue requests a stop at the next task heartbeat. T3 may continue until interrupted. Conversations and approved merge or deploy actions can continue. Work approval remains separate from an inventory.

## Local checks

```sh
NODE_ENV=test DATABASE_URL=postgresql://127.0.0.1:1/dearbuild_test node --import tsx --test --test-reporter=tap lib/build/*.test.ts lib/auth/{estio-public-site-policy,host-routing-policy}.test.ts 'app/(main)/dearbuild/status.test.ts'
```

The suite passed 123 tests, including five fixed-clock status tests. Strict TypeScript passed for the changed modules, tests and imports with the linked dependencies. The check used a temporary project configuration scoped to the task.

Headless Chrome rendered the Workspace, Form CSS and conversation sheet with synthetic responses. The fixture intercepted every request and allowed only local queue commands with synthetic state. It exercised the same cases at 1440 × 900 and 390 × 844.

- Initial load, empty, populated and filtered-empty screens, and missing control data.
- Independent queue and heartbeat states. Recent heartbeat expired before the next fetch. Future heartbeat and malformed inventory did not confirm either reading.
- Keyboard pause and resume, a pending write, duplicate key presses, and focus retention on success. A successful write with failed read-back showed an unconfirmed queue. An older response could not replace it.
- Refresh retry, Settings disclosure and focus return. Talk opened at the text field, contained keyboard focus, and returned focus on Escape.
- Document width matched the viewport in every measured state.

The check used the Workspace client with fixtures. The full Next.js build, live operator sign-in, actual Mac worker, model calls, service changes and deployment were outside this run.
