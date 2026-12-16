# Knowledge tracker 4.14 video generation

## Runtime

Video outline extraction asks for self-contained ideas and methods. It keeps examples with the idea, preserves viewpoint attribution, and uses method order only when the evidence supports it. A useful method can include its goal, mechanism, inputs, steps, conditions, checks and output. Related steps that need separate evidence can share a short method title and topic path.

The worker and paired Mac use the same video guidance. They retain the existing `studio.knowledge-extract.v4` and `studio.knowledge-extract.v5` schemas, validators and prompt IDs. An eligible queued batch can use the updated guidance on an updated executor. Previous executors can still finish the same batch contract.

The first implementation used the saved URL, OCR or correction provenance. Review found that speech-only parts of an upload could miss the new guidance. A selected record transcript, an uploaded transcript and a source-unit batch with speech now qualify directly, even without a URL. Notes, ordinary text, scripts and dedicated Code or Conversation paths retain their existing prompt selection. The video prompt preserves attribution and cautions against inventing a consensus, an opposing view or a required procedure from discussion order.

The opt-in Library comparison uses `studio.knowledge-library-comparison.v3`. It searches approved Knowledge for related ideas and methods, reads the current matching Statements, and treats equivalent coverage as support. It uses the current section's exact quotes and maps each applicable sentence and bullet to its supporting passages. The same receipt, revision, approval and usage checks apply. The model still sees one section at a time.

## Evidence

The following focused command passed 59 tests with synthetic adapters and device responses.

```sh
node_modules/.bin/tsx --test \
  lib/studio/worker/knowledge-extract.test.ts \
  lib/studio/companion/text-run.test.ts \
  lib/studio/companion/knowledge-library-comparison.test.ts \
  lib/studio/knowledge-curation.test.ts \
  lib/studio/companion/knowledge-conversation-comparison.test.ts
```

- The paired-Mac fixture captures the method prompt. It preserves exact anchors across speech units and rejects a missing unit or changed anchor.
- The hosted fixture captures the multi-perspective prompt and retains separate attributed findings from a discussion. Plain text retains its existing contract.
- The native comparison fixtures capture the restricted prompt and tools. They retain separate receipts for competing viewpoints. The method fixture blocks staging before retrieval and after a partial revision. The device fixture rejects a changed quote and accepts the corrected receipt with separate evidence references.
- The budget replay still fits the existing test ceilings. The largest populated replay estimates about 84,600 input and output tokens together against the 96,000-token lease.

The fixtures check prompt delivery, receipts and validation behavior. Model output quality and the database quote fences require separate acceptance. No provider, production or disposable database ran for this change.

## Handoff

The web and companion versions can roll out independently because the queue and evidence contracts are compatible. Upgrade the paired Mac to Studio Companion 102 before testing the new paired-Mac prompts. After the approved companion update, check its heartbeat and run acceptance with an authorized video. Inspect a supported method, a non-tutorial discussion, a repeated idea and a saved quote. Existing findings remain available with their original evidence. No work starts on those results automatically.

## Coordinator review

The updated routing check covers transcripts without URLs on the curated and uncurated paths. A plain text control retains the original guidance. The 59 focused tests passed again after the fix. Strict TypeScript passed for the eight changed TypeScript entries and their imports. This verifies selection and output validation. It does not measure live model quality.
