# Knowledge v2 Phase 2 · Batch B evidence

Batch B covers 2.2b (local encoder and routing), 2.2c (background reindex) and 2.1c (hybrid shared reader). It did not deploy and made no paid API calls.

## Local embedding model pin

| Item | Value |
| --- | --- |
| Model | `intfloat/multilingual-e5-small`, 384 dimensions |
| Revision | `0a68dcd3dad5b4962a78daa930087728292b241d` |
| Adapter profile | `e5-onnx-cpu-v1` (ONNX Runtime CPU, mean pooling, L2 normalisation) |
| Licence | MIT (registered in `lib/studio/local-models.ts`) |
| Files | `onnx/model.onnx` (about 470 MB) and `onnx/tokenizer.json` (about 17 MB), each checked by SHA-256 before every use |
| Prefixes | `query: ` and `passage: ` |
| Runtime pins | `onnxruntime==1.23.2`, `tokenizers==0.22.1`, `numpy==2.2.6`, `huggingface_hub==0.36.0` in an isolated venv (about 226 MB) |
| Declared footprint | 0.5 GB weights, minimum 8 GB memory, 2 GB free disk |
| Limits | Eight texts per call, 4000 characters each, 512 tokens, two threads, niceness 10, offline, 30 s timeout |

The encoder runs on the person's Mac only. No paid embedding route is eligible. Without the encoder, readers use the lexical service and work waits.

## Migrations

Forward-only, no transaction statements in the files, batch A migrations unchanged:

- `20261219222000_knowledge_v2_embedding_route`
- `20261219223000_knowledge_v2_embedding_reindex`
- `20261219224000_knowledge_v2_hybrid_reader`

Production rehearsal, as reported by the implementing sub-agent (not repeated in this verification): all three applied in one transaction and rolled back cleanly.

## Grouped retrieval evaluation

Real pinned local embeddings ran on this Mac. The fixture holds 12 phrasings in four groups, with hard negatives from another subject and another Location, plus one held-out phrasing. The held-out phrasing is not counted below. The harness fails if hybrid misses expected support for any phrasing, including the held-out one. It passed.

| Mode | recall@8 | Unsupported / candidate citations |
| --- | --- | --- |
| Lexical | 7/9 (77.8%) | 24/31 |
| Vector only | 9/9 (100%) | 51/60 |
| Hybrid (RRF) | 9/9 (100%) | 51/60 |

Hybrid fixed both lexical misses (the semantic phrasings). Unsupported candidate citations rose in absolute terms because lexical returned few hits, while vector and hybrid fill the eight slots. The answer contract (2.5a) must filter citations. No scoped-out hit entered any result.

Timing: encoder batches 0.75 to 1.5 s each; combined lexical, vector and hybrid read 3.7 to 11 ms per phrasing.

## Verification

- `scripts/test-studio-ai-routing.sh` passed on disposable PostgreSQL 17 with pgvector. It includes the new embedding route, reindex and hybrid reader SQL suites, the generation race, and the pgvector-missing rejection.
- Node tests in that run: 94 passed, 0 failed (five suites).
- Full `npm run build` passed after rebasing onto `61102327`, with the release environment and local database URL placeholders.
