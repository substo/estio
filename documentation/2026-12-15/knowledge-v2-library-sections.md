# Knowledge 4.6 Library sections

## Release contract

Migration `20261219277000_knowledge_v2_library_sections` extends the existing Library intake and result. Companion 97 reports and claims with `knowledgeLibrarySectionsVersion: 1`. The job uses `sourceSectionsVersion: 1` and the existing paired-Mac subscription allowance. Short sources can use the earlier reader. The new reader covers timed sources longer than ten minutes, with more than 24 native positions, or with dense text. An OCR pass with empty frames also uses sections.

`read_thread` returns the current unit, its source version, the exact primary text and native positions, and overlapping context. Transcript and slide passes retain separate source pins. The transcript pass sees the OCR available when it queues. A later OCR pass uses the verified slide capture and the associated speech. Each speech or OCR quote must come from the current primary part. A repeated frame has one OCR position and all its occurrence ranges. The transcript pass receives that frame at each overlapping section. Records for empty OCR identify the frame and give the reason.

The section plan uses occurrence starts and pauses when available. It also bounds the timeline width and estimated payload size. A lease gets one section and a fresh model context. A context or per-lease limit bisects the incomplete interval at a native position boundary. A single native position that still exceeds the allowance stops with the source position saved. Raising a limit does not reset spent allowance.

The native response carries `sourceCheckpoint`. The Mac journals it with the existing lost-response recovery. The device completion commits usage, verified Statement effects, the unit outcome, and the next cursor in one transaction. Retry keeps the job and its earlier results. An identical completion can be acknowledged again. A changed receipt under an old lease fails. Library displays saved section counts and current accepted or pending effects. A split can increase the total section count.

## 4.7 and 4.8 handoff

- `studio_knowledge_library_source_units` is the private cursor view. It exposes the item, primary fingerprint, related capture, ordered native address, unit ID, input revision, and saved outcome. The unit address is separate from the input revision. Reuse an outcome only when the item scope, goal, unit ID and input revision agree.
- `studio_knowledge_library_unit` derives the input revision from the primary text, native coordinates and selected related text. Apply correction overlays when assembling the read input. Include the overlay and its dependencies in that revision. Reuse the native `transcriptionId`, `chunkIndex`, and `segment` keys. Retain the original text and offsets for exact quotes. Route corrected quotations through their own versioned anchor mapping. 4.6 pins late OCR for the separate slides pass. 4.7 owns correction, selective transcript replay, and summary ordering.
- Keep 4.8 authorization at `studio_request_import_knowledge` and the existing direct import or authorized watch binding. Resume and OCR completion use the saved destination. This section protocol starts after intake authorization.

## Verification

The disposable device fixture uses synthetic captures with the observed durations, position counts and similar text sizes. It passed on PostgreSQL 17.10 and pgvector 0.8.0. It runs the real import request, claim, read, proposal, failure, completion, result and receipt functions. It verifies the old companion wait, zero API spend, a context split, a disconnected retry, lost and changed receipts, original speech anchors, automatic and Review effects, late OCR, contiguous coverage, and Location isolation.

| Capture | Speech sections | Slide sections | Coverage |
|---|---:|---:|---|
| 1,125 seconds | 37 | 35 | 299 segments, 70 slides, 77 occurrences, two empty OCR frames |
| 2,396 seconds | 26 | 35 | 311 segments, 35 slides, 45 occurrences |

The scripted 19-minute result saved one addition and one proposal for Review. The 40-minute result saved two additions, including one from its last section, and one proposal for Review.

Thirty focused companion, device and import tests passed. Sixty-one rendered component tests passed. The changed-module TypeScript and diff checks passed. The approved recordings, signed-in interface, and actual provider results remain for coordinated acceptance.
