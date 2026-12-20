# DearBuild 4.1a — Preview the destination of a saved Library note

Local branch `t3/routing-preview-cases` started at `4673370f8086cd8e02d1208824b9cdcd06b15941` after a clean fast-forward. Only [offline tests](../../lib/build/routing-preview.test.ts) call [previewRouting](../../lib/build/routing-preview.ts). The [Library examples](phase-4.md#41--route-a-saved-library-note) use [synthetic observations](../../lib/build/test-fixtures/library-routing.test.data.ts).

The function starts after someone proposes an association. It returns one description for the owner. It has no application caller, clock, random input, database, network or worker connection. Repeating the same snapshot returns the same description. Nothing is saved, queued, sent or approved.

## Where the inputs must come from

`RoutingPreviewInput` describes private evidence for one authorized read. It is not a request format. The tests supply all evidence. No verifier, owner classification store or routing policy was added here. Shape and equality checks alone cannot prove authority.

| Input | Evidence required before a future caller uses it |
| --- | --- |
| `receipt` | Check the [original save](review-note-transaction.md) against the immutable note. Take the project and concrete edition from the authorized server scope. Use the original event ID and recorded time. The browser receipt proves storage only. |
| `association` | Supply the latest owner classification revision for that event. A proposed feature or process still needs confirmation. Use the [permanent ID, explicit edition and reviewed node revision](talk-identity.md). Keep the classification revision separate from the node revision. |
| `disposition` and `outcome` | Require an explicit owner decision for an idea or request and separate evidence of the intended result. Use `unknown` and `unclear` when undecided. Never derive them from a title, page, placement, goal, message, proposal, alias or supplied ID. |
| `delivery` | Supply the authorized attempt history for this exact project, edition and event. Use `none` only after verifying no outstanding or delivered attempt. Use `unknown` for missing evidence. Only a verified historical local Talk reference may appear with an earlier classification revision. |
| `snapshot` | Independently recheck the selected subject, current classification revision and event. Verify coverage of all relevant open discussions and work. A recent list, empty result or [verified discussion summary](subject-discussions.md) alone cannot establish completeness. Planning needs a separate positive decision. Worker readiness requires independent evidence. |
| `conversations` | Use one checked planning Talk per local ID with its saved subject, review flag and state. Project linked [open work](../../lib/build/briefing-work.ts) as stages from the existing ledger. Include every open stage. Report incomplete coverage for omitted work and conflicting coverage for inconsistent links. Never substitute a mirror, external report, raw thread ID or new job list. |
| Discussion outcome | Compare each purpose against this event and classification revision. Use `match` for the same verified outcome, `alternative` for another plausible purpose, `unrelated` only for a verified exclusion and `unknown` for missing evidence. Never reuse comparisons across corrections. |
| Destination | Verify ownership and binding separately from the local Talk link. Only a verified identity can be `busy`. Check [destination support](talk-destination.md), including reassignment, closure, access and profile changes. A busy observation grants no access. |

Scope the read before loading candidates. Reject ambiguous project links, including collisions outside the result window. Recheck access before disclosing anything. Keep the existing pilot restrictions. The synthetic second project and edition test isolation only.

## What the owner can learn

Each result has a short explanation. A hold identifies its reason. A clarification asks one question. Choices use sorted local discussion references for stable comparison. Resolve them under current owner authority before displaying labels. Keep titles, transcripts, original prose, thread locators and private evidence out of the result.

| Library case | Preview |
| --- | --- |
| Owner confirms **Import video** and wants to preserve notes. One idle discussion covers that outcome. | Suggest that discussion. Its unstarted proposal stays unchanged. |
| Duplicate warnings and preserving notes are both plausible. | Ask which outcome the owner means. Two exact matches ask which discussion to use. Recency and array order never break a tie. |
| The owner separately confirms one purpose for each of two notes on the same page. | Suggest only the discussion for each confirmed outcome. Exclude other projects, editions and subjects, even with repeated local IDs. |
| A future option is an idea. A comment imitates a command. | Keep the idea. Ask about any unconfirmed association or disposition. Ignore commands in prose. |
| No matching discussion remains. | Offer planning only for a clear request with complete evidence, an available worker and explicit permission. |
| A revision changed, evidence is incomplete or links conflict. | Hold with `stale`, `incomplete` or `conflicting`. None establishes an empty search. |
| An open turn or linked task occupies the matching conversation. | Wait for that conversation. A pending question, failure, blocked task or review needs attention. An offline worker or unsupported destination prevents a new route. |
| The owner corrects the feature before dispatch. | Hold the superseded pending destination. Preview the latest selection again only after confirming retirement of the unsent attempt. |
| The acknowledgement is missing, or a correction follows confirmed delivery. | Reconcile the prior destination and receipt state first. A repeated confirmed delivery stays closed. A known rejection needs a separate retry decision. |

## Boundary for 4.1b

1. Recover missing inbox records from authorized saved notes after interruption. Enforce one record per project and event. Compare the immutable original and reject conflicting reuse. Identical prose under another event remains separate.
2. Preserve each owner correction and the original note. Keep the classification, destination, policy revision, worker binding and [attempt identity](action-attempts.md) separate. Recheck all of them after waits. Reuse BuildTalk and BuildJob for discussion and work.
3. Serialize competing claims. Require one active attempt. Retire a superseded pending destination only if dispatch could not have occurred. Treat a lost response or possible send as uncertain. Reject late receipts from previous attempts. Never copy a transcript to a corrected feature.
4. Keep delivery disabled. A preview proves neither durable deduplication nor delivery. Test races, revocation, offline recovery and exact message acknowledgement in 4.1c. Preserve separate authorization for disclosure, editing, merge and deployment.

## Local verification

Node 26.6.0 passed **32 tests with zero skips**, including 18 preview cases. The existing note suite uses an offline Chrome fixture. A separate in-memory esbuild check found no external imports or Prisma, worker, transport or provider modules in the preview bundle.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{routing-preview,library-history,review-note}.test.ts
```

The first type check imported the owner discussion API. Its type dependencies reached the existing store and failed against the older linked Prisma client. The standalone projection now imports the Talk subject and Build contract directly. It mirrors the [local planning ID exclusions](../../lib/build/subject-discussions-api.ts). Keep those checks aligned until a shared standalone validator is available. The dependency link stayed read-only.

The final gated strict TypeScript check passed. It extended the repository settings for the preview, its fixture, tests and imports with emit and incremental output disabled. Git whitespace checks passed.

During checkout registration, the [closeout script](../../scripts/worktree_closeout.py) ran `t3 thread show` once for the owning session despite the no-T3 instruction. The preview and tests made no T3 calls. No shared database, Prisma generation, model call, worker activation, full application build, release integration, push or deployment ran. Retain the unpublished checkout for review.
