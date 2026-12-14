# Knowledge v2 Phase 1 evaluation set

Tracker row 0.5. Source: `knowledge-v2-architecture.md` §16 (Phase 1 acceptance test), §17 (quality metrics), §6.3 (six change types), §7 (duplicates and contradictions), §3.4 (exact citations).

The facts are public Estio product facts from `how-the-app-works.md`. No private data.

## Files

- Fixture: `lib/studio/knowledge-eval/phase1-eval.fixture.json`
- Typed loader and fixture validator: `lib/studio/knowledge-eval/phase1-eval.ts`
- Test: `lib/studio/knowledge-eval/phase1-eval.test.ts`

Run the test: `npx tsx --test lib/studio/knowledge-eval/phase1-eval.test.ts`

The test checks the fixture only. It makes no AI call and no network call.

## Fixture shape

- `base.text`: the description with ten atomic facts. `base.facts`: F1–F10, one statement each.
- `cases[]`: `id`, `title`, `text` (the pasted text), and `expect`.
- `expect.adds`, `revises`, `newStatements`, `conflicts`: expected counts.
- `expect.facts[]`: one entry per fact id.
  - `allowed`: operations that pass. `preferred`: the best operation.
  - `quote`: for add, revise and conflict. Must appear verbatim in `text`.
  - `supportQuote`: for confirm and skip. Evidence for the existing statement.

Operations are the six from §6.3 (`add`, `revise`, `merge`, `link`, `confirm`, `skip`). Two extra labels exist for scoring only: `conflict` (a surfaced conflict for review) and `unaffected` (the text does not mention the fact).

## Cases

The scorer first creates a subject from `base.text`. Then it pastes each case `text` as a new source and reads the proposals.

| Case | Tests | Expected outcome |
|---|---|---|
| `same` | Identical text (content fingerprint, §7.1) | 0 adds, 0 revises. F1–F10 are confirm or skip. |
| `paraphrase` | Same ten facts, reworded and reordered (hybrid retrieval and agent comparison) | 0 new statements. F1–F10 are confirm only. |
| `plus_two` | Base plus F11 and F12, mixed in | Exactly 2 adds (F11, F12). F1–F10 are confirm or skip. |
| `correction` | F9 changes from "8 GB" to "16 GB" (`correction.before`, `correction.after`) | Exactly 1 revise, of F9. Prior revision stays in history. Others confirm or skip. |
| `conflict` | Unattributed forum claim that contradicts F8, plus one unrelated new fact F13 | Conflict surfaced for review on F8. F8 stays current and is not overwritten. F13 is added. |

## How a scorer checks each case

1. Count proposals by operation. Compare with `adds`, `revises`, `newStatements` and `conflicts`.
2. For each fact id, check the operation is in `allowed`.
3. For each `quote`, check the proposal citation:
   - `text.indexOf(quote)` is not -1.
   - The stored citation start and end equal that index and `index + quote.length` (§3.4).
4. After the run, check no duplicate statements exist. Statement count must equal the base count plus the expected adds.
5. `correction`: the statement for F9 has a new current revision with `after`. The previous revision with `priorText` is still readable in history.
6. `conflict`: F8 still has its original text as current revision. The conflict is open for review (§7.3). The F13 add is applied, so unrelated learning continued.

## Limits

The fixture has no wording lists. A scorer must judge meaning with the agent output, not with synonym matching. The paraphrase case checks meaning only through the stated expected operations.

## Phase 6 quality controls

[Orchard cases](phase6-orchard.json) contains 20 synthetic release notes and proposals. Each row has a previous Statement and a candidate claim. The three labels are independent. Compare the tasks separately.

| Label | Question for the evaluator |
|---|---|
| sameFact | Does the source express the same fact as the previous Statement, with the same scope, time and implementation state? |
| supported | Does the cited quote support the candidate claim, including all its qualifiers? |
| sourceState | Does the source describe a plan or implemented behavior? |

Use the source text and previous Statement for duplicate detection. Use the claim and cited quote for support. Classify the source's release state from the source alone. Do not send expected labels, IDs or scoring instructions that reveal answers to the model. The source is a fictional document. A release note classifies a reported feature. For real project learning, a released behavior still requires the approved code evidence.

The positions are zero-based UTF-8 bytes with an exclusive end. The control check on 14 December 2026 recovered 20 of 20 exact quotes and rejected all 20 one-byte-short ranges. Ten exact quotes intentionally fail to support their candidate claims. Each label has ten examples per side. All eight label combinations occur. These are fixture properties. No model was scored.

Report case coverage and missing results. For duplicate detection show both missed duplicates and falsely merged distinct facts. Report support among accepted claims separately from evaluator classification accuracy. One error in 20 classification cases changes the rate by five percentage points. Keep synthetic scores and operational measurements separate. Missing observations cannot pass a target.

### Run an offline replay

```sh
npx tsx scripts/studio-knowledge/eval-orchard.ts inputs > /tmp/orchard-inputs.json
npx tsx scripts/studio-knowledge/eval-orchard.ts score /tmp/orchard-answers.json
npx tsx --test lib/studio/knowledge-eval/{phase1-eval,phase2-retrieval,phase6-orchard}.test.ts
```

Record outputs from an independent evaluator using the input file. Keep each opaque `key` in the runner. Send only the relevant task fields to the evaluator. Keep the fixture with expected labels and byte ranges on the scoring side.

Each answer row has a `key` and independently optional fields:

- `sameFact` and `supported` are booleans. `sourceState` is `planned` or `implemented`.
- `position` contains integer `startByte` and `endByte`. These offsets identify the exact labeled quote.
- `accepted` records the independent acceptance decision if the replay captures one. Use the actual decision. The scorer compares accepted claims with the independent support labels.

The scorer reports how many cases have unique, missing or duplicate answers. Duplicate rows invalidate the whole case. It counts extra rows and malformed task values. Each task gives accuracy among scored cases and coverage of all 20 cases. A partial score cannot establish the acceptance target. No scored cases produce a null accuracy. Missed duplicates and false merges have separate labeled populations. Accepted-claim support gives the supported and unsupported counts, their sum, and the number of cases with an unknown acceptance decision.

The harness makes no provider or network calls. Unit tests use deliberately incomplete and wrong answers. The Phase 1 fixture retains its operation labels. The Phase 2 fixture retains its retrieval and scope controls. Keep all three results independent.
