import assert from "node:assert/strict";
import { mock, test } from "node:test";

const recordId = "72627b67-3bb2-4298-ba88-4ef41ca25c40";
const statementId = "72627b67-3bb2-4298-ba88-4ef41ca25c41";
const evidenceId = "72627b67-3bb2-4298-ba88-4ef41ca25c42";
const transcriptionId = "72627b67-3bb2-4298-ba88-4ef41ca25c43";
const correctionRevisionId = "72627b67-3bb2-4298-ba88-4ef41ca25c44";

test("the Library route uses the authorized citation identity and the current capture fingerprint", async () => {
  const transcript = "[00:00:12] The first passage.\n[00:00:12] The saved passage.";
  const quote = "The saved passage.";
  const startChar = transcript.indexOf(quote);
  const position = { type: "speech", transcriptionId, sourceVersion: "saved-version", startChar, endChar: startChar + quote.length };
  let evidence: unknown = { quote, source: { recordId, removed: false }, positionStatus: "verified_native", position };
  let current = true;
  let corrected: string | null = null;
  let useCorrectionAnchor = false;
  let reads = 0;
  mock.module("server-only", {});
  mock.module("./knowledge-subject-sources", { namedExports: { getSavedEvidence: async (...args: unknown[]) => {
    assert.deepEqual(args, ["active-location", statementId, 2, evidenceId]);
    return evidence;
  } } });
  mock.module("./studio-db", { namedExports: { studioDb: { one: async (query: { strings: string[]; values: unknown[] }) => {
    reads++;
    if (useCorrectionAnchor) {
      assert.deepEqual(query.values, ["active-location", recordId, 7, correctionRevisionId, transcriptionId, 0, 2, 2, 2 + quote.length, quote]);
      assert.match(query.strings.join(" "), /studio_corrected_transcript_quote/);
      return current ? { transcript: corrected } : null;
    }
    assert.deepEqual(query.values, ["active-location", recordId, 7, transcriptionId, "saved-version"]);
    assert.match(query.strings.join(" "), /NOT r.archived AND r.deleted_at IS NULL/);
    assert.match(query.strings.join(" "), /studio_knowledge_raw_source_version/);
    return current ? { transcript, corrected } : null;
  } } } });
  const { getSavedTranscriptCitation } = await import("./saved-transcript-citation");
  const read = () => getSavedTranscriptCitation("active-location", recordId, 7, { statementId, revision: 2, evidenceId });
  assert.equal((await read())?.line, 1);
  corrected = transcript.replace("first passage", "different opening passage");
  assert.equal((await read())?.line, 1, "An unchanged line stays addressable when a prior line grows.");
  corrected = transcript.replace("saved passage", "corrected passage");
  assert.equal((await read())?.line, null, "A changed line keeps its historical evidence card.");
  current = false;
  const historical = await read();
  assert.equal(historical?.line, null);
  assert.equal(historical?.evidence.quote, quote);
  for (const unauthorized of [null, "erased", { quote, source: { recordId, removed: true }, position },
    { quote, source: { recordId: statementId, removed: false }, position }]) {
    evidence = unauthorized;
    assert.equal(await read(), null);
  }
  assert.equal(reads, 4);

  useCorrectionAnchor = true;
  current = true;
  corrected = transcript.replace("The saved passage.", `🌱 ${quote}`);
  const correctedPosition = { ...position, recordId, correctionRevisionId, chunkIndex: 0, segment: 2,
    segmentStart: 2, segmentEnd: 2 + quote.length, startChar: startChar + 2, endChar: startChar + 2 + quote.length };
  evidence = { quote, source: { recordId, removed: false }, positionStatus: "verified_native", position: correctedPosition };
  assert.equal((await read())?.line, 1);
  current = false;
  assert.equal((await read())?.line, null);
  evidence = { quote, source: { recordId: null, removed: true }, positionStatus: "verified_native", position: correctedPosition };
  const removed = await getSavedTranscriptCitation("active-location", recordId, null, { statementId, revision: 2, evidenceId });
  assert.equal(removed?.evidence.quote, quote);
  assert.equal(removed?.line, null);
  assert.equal(await getSavedTranscriptCitation("active-location", statementId, null, { statementId, revision: 2, evidenceId }), null);
  assert.equal(reads, 6);
});
