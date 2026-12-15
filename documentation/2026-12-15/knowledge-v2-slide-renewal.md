# Slide-only processing during an interrupted renewal

15 December 2026. Local acceptance at `661a686c`. Both the [worker runner](../../lib/studio/worker/runner.ts) and the [slide handler](../../lib/studio/companion/video-transcribe.ts) matched the hosted revision. The check used disposable media. It did not open or rerun the designated Library record.

## Combined check

I ran the real slide handler inside `runStudioJob` with `companionLeaseSeconds`, the same function the Mac uses. The [video fixture](../../lib/studio/companion/video-transcribe.test.ts) supplied a cached synthetic video and a saved transcript. It replaced the media subprocesses and upload service. A local queue checked the worker ID, job ID, lease token and renewal duration. Node's test clock advanced one second per step during frame extraction.

The initial lease lasted 120 seconds. The first successful renewal increased it to 600 seconds. After five renewals, I interrupted renewal replies at second 180. During the interruption the queue returned a transport error at each attempt.

| Simulated interruption | Elapsed seconds | Successful renewals | Failed renewal attempts | Lease losses | Completion receipts | Frame uploads |
|---|---:|---:|---:|---:|---:|---:|
| 420 seconds | 1,800 | 46 | 210 | 0 | 1 | 2 |
| 660 seconds | 750 | 5 | 285 | 1 | 0 | 0 |

The first job kept its saved transcript, reported both frames ready and passed the device completion parser. In the second run, the last confirmed extension at second 150 expired at second 750. The handler stopped before publishing a result. Both runs made zero transcript writes, model requests and YouTube requests.

## Repository checks

All 11 focused tests passed.

```sh
node --import tsx --test --test-name-pattern='renewal|lease|redo slides only|saturated workers|hung renewal' lib/studio/worker/runner.test.ts lib/studio/companion/video-transcribe.test.ts
```

The command runs the existing handler and worker tests. The combined clock simulation was separate. Actual media processing under sustained Mac load, sleep and live server renewal remain unverified. Keep C.2 open for an approved live check.
