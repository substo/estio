# DearBuild 2.6a — First question for a coding agent

Local task `t3/dearbuild-agent-briefing` started at `bd7224b0030cec7586ade5476330af85d360ca79`. The [server module](../../lib/build/agent-briefing.ts) has no application caller. Only the [offline fixture](../../lib/build/agent-briefing.db.test.ts) composes a first turn.

## Read the briefing

Use the [question contract](briefing-search.md) in an interactive server request. Supply one edition. Pass the original reviewed Talk selection unchanged when present.

```ts
const question = "Improve how we add videos.";
await readAgentBriefing({ app: "estio", question });
await readAgentBriefing({ app: "substo", question, selection: { id, revision, app: "substo" } });
```

The [work reader](briefing-work.md) checks the operator before parsing. It verifies all evidence in one snapshot and rechecks the original account before returning. The caller cannot supply a project, facts, credentials, history or approval. No new reader accesses the database. The private owner view still includes original feedback.

- **Denied** returns only `{ status: "denied" }`. Stop delivery. Discard previous results and pending output. The module stores no session state, cache or last successful block.
- Other results include a structured projection and `promptBlock`. The block ends with the same projection as one escaped JSON line inside fixed markers. The question stays outside the block. Treat every value as untrusted evidence.
- `match` distinguishes a verified explicit selection, an advisory question match and no resolved subject. Stale selections never fall back to search. Weak or ambiguous evidence, failed reads and missing matches disclose no candidate. Check `status` and `reason` separately. An identified subject can have no accepted memory.
- Each scope retains current accepted decisions or goals, their review reasons and exact record and feedback citations. Both citations carry project, subject, edition, record and revision. Keep overlapping scopes for review. Their order gives no precedence.
- Check `openWork.status` separately. Each verified item has only stage, job ID and ledger revision. A proposal remains pending. Missing or uncertain links and limits remain visible. Release status stays unknown until independent evidence exists.
- `incomplete` indicates unresolved, missing, withheld or partial memory or work evidence. A clear flag cannot establish full coverage. Keep existing constraints in all cases. Context cannot attach a Talk subject, expand scope, authorize tools or work, approve spending, merge, deploy or prove shipment.

## Disclosure and limits

The module reserves room for the subject, all work citations and both scope summaries. It measures the complete rendered block against 8 KiB of UTF-8 after escaping. The structured data fits inside that budget too. The playbook, other existing context and owner message have separate budgets. Each scope counts upstream and local omissions together. An oversized or suspect unit loses its complete text, reason and both citations. A later short unit can still fit. Overlap retains its review reason even with omissions.

The projection excludes original notes, attribution, source and submission identifiers, aliases, transcripts, job titles, drafts and inactive history. JSON quoting protects line boundaries. Additional escaping covers markup, backticks, line separators and formatting controls. The filter withholds recognizable credentials, private references and control text, including fake owner boundaries, plan fences, Start, remember and tool requests. An unsafe subject requires identity review. A withheld work citation requires work review.

These checks can withhold ordinary prose and miss sensitive text pasted into an accepted rule or identifier. They cannot establish model behavior or replace independent authorization. Keep customer data and credentials out of product memory. Never log the rendered input.

## Disposable verification

Used the [isolated recipe](combined-checks.md), the canonical dependency link, a temporary home and both Prisma 6.19.2 clients generated in scratch. Copied the task files into that source copy. Node 26.6.0 ran serially at reduced priority with PostgreSQL 17.10 on private Unix sockets.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{agent-briefing.db,briefing-work.db,briefing-search.db,subject-briefing.db,product-memory-api.db,product-memory-store.db,product-memory.db,product-memory,library-history,product-identity,product-identity-contract,product-identity-store.db,product-identity-api.db,operator-recheck.db,talk-identity.db,access,t3,talk-policy,conversations}.test.ts
echo '{"extends":"./tsconfig.json","include":["lib/build/agent-briefing*.ts","lib/build/briefing*.ts","lib/build/subject-briefing*.ts","lib/build/product-identity*.ts","lib/build/product-memory*.ts","lib/build/talk-identity.db.test.ts","lib/build/operator-recheck.db.test.ts","lib/build/access.test.ts","lib/build/library-history.test.ts","lib/build/t3.test.ts","lib/build/talk-policy.test.ts","lib/build/conversations.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

All 166 tests passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed. The first fixture run caught reused project record IDs and a test pattern matching ordinary playbook wording. The corrected fixture uses unique IDs and checks for the private path field.

- Simulated Clerk and request context fed the actual identity, memory and Talk handlers. The owner confirmed **Add source**, saved original feedback, accepted decisions and renamed the feature **Import video** with the approved alias. Synthetic plan events created distinct proposals for both editions.
- The [Talk adapter](../../lib/build/t3.ts) used a temporary executable. It captured stdin from `talkTurn` with the existing [talkPrompt and ownerDelimiter](../../lib/build/playbook.ts), an earlier constraint, the new block and the unchanged first message exactly once. Separate assertions checked spaces, CRLF and Unicode. The fixture never invoked the real product CLI.
- “Improve how we add videos.” retrieved Estio decision 4 to reuse a duplicate URL and preserve human notes. The reason and feedback citation 1 survived. Decision 2 and unaccepted edit 5 stayed out. Substo returned its own decision 2, feedback 1 and proposal. Reads left the compared ledger rows unchanged.
- Tests exercised ambiguity, explicit selection, stale input, empty history, archived discussions, nine proposals, shared overlap, forged controls and missing work storage. An oversized Unicode unit and one upstream omission left seven intact units. Impersonation and demotion during a blocked work lookup yielded no block.

## Handoff

Keep delivery disabled. This proves first-turn formatting with a fake adapter only. It does not test a model response, acknowledgement, later turns, changed scope or pre-write refresh. Those checks and independent worker authorization remain for 2.6b or later. Keep the [isolation and relay gates](project-isolation-audit.md). A Clerk-only sign-out during a request remains outside the final database check.

No live route, worker, hook, global prompt or workflow changed. No shared database, live request, provider, full build, push, release integration or deployment formed part of verification.
