# Knowledge Phase 3 Mac resource scheduling

Companion 78 reports `knowledgeResourceVersion: 1`. Its resource sample uses the macOS pressure level, reclaimable memory, change in swap and one-minute load per logical CPU. The two read-only commands have 1.5-second timeouts. Samples are at least five seconds apart. A stale or missing sample allows basic Mac checks. Moderate pressure also permits Ask AI. Three healthy samples release a background hold.

The production runner shares one heavy slot with E5 batches, CLI checks, model maintenance and media preparation. A basic Mac check can use a separate slot. The database checks Ask AI before owner video or background claims. It keeps queued jobs and their attempts intact while they wait. It also checks active job and E5 leases before permitting new heavy work. Jobs and the Library show the resource wait where it affects a queued paste or transcription. Heartbeats, lease renewal and saved completion replay continue independently.

Video transcription decodes PCM to a bounded temporary file. Parakeet reads 120-second windows with 15-second overlap. The model process exits and Studio saves the transcript before the slide transfer. Frame decoding and OCR run one slide at a time. The existing saved-transcript recovery path can resume the slide pass. E5 encodes up to two passages per inference on 8 GiB and submits the whole leased batch in order. PostgreSQL retains the lexical and vector indexes on disk.

Ollama admission uses the installed model size and architecture metadata. It estimates the F16 KV cache and sets aside memory for macOS and inference buffers. It sends full prompts with a bounded context and requests immediate unload after each reply. A model without enough evidence for the estimate stays unavailable. Existing authority, route preference and budget checks still apply.

## Verification

- PostgreSQL 17.10 with pgvector 0.8.0 passed the disposable AI routing suite. The production runner, HTTP queue and SQL fixture used simulated transports. Ask AI ran before the queued paste and video. A light check completed during the Ask lease. The fixture forced pressure during the provider turn and observed another heartbeat before completion.
- A video claim resumed after three healthy samples. The fixture lost its claim reply and verified that its lease excluded another heavy claim and an E5 claim. The E5 batch then leased and saved simulated vectors. Its lease blocked a paste claim. The existing renewal tests covered retry, timeout and refused leases.
- A lost paste completion reply replayed under critical pressure. Restart and lease takeover reconstructed 3,300 numbered records in 14 sections. The fixture recorded 14 distinct changes, one expired lease, one stop notice and zero API charges.
- The focused TypeScript suites passed 146 tests. Changed-module type checking and `git diff --check` passed. The Python slide suite passed 10 tests. FFmpeg decoded 126 seconds of generated audio in a scratch fixture. Simulated inference verified the 120-second window, overlap and final 21-second window.
- The read-only sampler on the 8 GiB Mac returned normal pressure, 55% reclaimable memory, 2,540.56 MiB of existing swap and 0.43 load per logical CPU. The tests used injected pressure.

## Offline model check on the 8 GiB Mac

The orchestrator ran the production transcription script at f7ca2dd5 twice. Both runs used synthetic speech, FFmpeg and the installed offline Parakeet model on Metal. Each clip included three short phrases with silence between them. The second phrase began in the overlap at 110 seconds. Each expected marker occurred exactly once. The last phrase started at 121 seconds in the short clip and 211 seconds in the longer clip.

| Audio duration | Detected starts in seconds | Model load | Inference | Peak MLX memory |
|---|---|---|---|---|
| 126 s | 0.08, 109.76, 120.68 | 2.657 s | 4.213 s | 2,295 MiB |
| 216 s | 0.08, 109.76, 210.76 | 1.515 s | 7.178 s | 2,295 MiB |

Both processes exited. The macOS pressure level was normal before both runs. It rose to level 2 after the longer run and returned to level 1 on the next check. These point samples do not establish peak system pressure or memory release time. The check used no live companion jobs. The generated audio and transcript files were removed after each run.

## Release boundaries

Apply migration `20261219246000_knowledge_v2_mac_resources` and deploy the matching API before upgrading the Mac. Companion 78 uses the new claim endpoint. Older companions keep their prior scheduling. Live model unloading across jobs, physical sleep or restart, and signed-in UI checks remain open. A stop before transcript acknowledgement can repeat that transcription stage. The local gate covers the companion process. Independent programs on the Mac can still use resources.

Full build, rollback rehearsal, push and deployment belong to phase integration.
