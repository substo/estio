# Phase 6 topic identity and database checks

## Observed merge at b1a38874

On 14 December 2026, a disposable PostgreSQL 17.10 cluster loaded the synthetic [routing fixture](../../scripts/test-studio-ai-routing.sh) through migration 20261219256000. The setup included the SQL checks. It excluded provider runs, TypeScript checks and concurrent race scripts. Phase integration runs the complete suite separately.

The test used the existing synthetic member fixture. It created two top-level topics, Water supply and Irrigation. It placed Sprinklers under Water supply and merged Water supply into Irrigation. It repeated the same request ID. It rolled the test transaction back.

| Check | Result before 6.1 |
|---|---|
| Source topic ID remains in the topic table | No |
| Child moved to the destination | Yes |
| Destination ID remains in the topic table | Yes |
| Replay returns the original receipt | Yes |

The subject page checks the selected ID against the current tree. The missing ID is a saved-link risk. The test did not exercise a signed-in browser. Preserve replay and child movement. Cover former-ID resolution through the page, the reader and Review.

## Test setup reuse

An isolated dump of the synthetic database occupied 3.3 MiB. A fresh cluster verified its checksum, restored it, repeated the four checks and passed the project Ollama assertions in 4.1 seconds. Both temporary database clusters stopped and their data folders were removed. The dump contains no production data. Reuse it for focused work only while the base migrations and setup match. Apply all later migrations in order. Run the full suite from scratch at integration.

## Implementation time

Six completed Phase 5 implementation tasks took 7,663 seconds of combined elapsed run time. The interval from the first start to the last completion was 7,962 seconds. The five gaps took about 299 seconds. These timings exclude release integration. They do not measure model billing or prove a cost advantage for a different model. Retain one Sol implementation task at a time. Focus on reusable fixtures and direct regression checks.
