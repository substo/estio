import { correctedSpeechPosition, describeEvidencePosition, type SavedEvidence } from "@/lib/studio/knowledge-evidence-policy";

export function SavedTranscriptProof({ citation }: { citation: { evidence: SavedEvidence; line: number | null } | null }) {
  const corrected = citation ? correctedSpeechPosition(citation.evidence.position) : null;
  return <section id="saved-citation" tabIndex={-1} aria-label="Saved transcript citation"
    className="scroll-mt-24 space-y-2 rounded-lg border bg-card p-4 text-sm">
    <h3 className="font-medium">Saved transcript citation</h3>
    {citation ? <>
      <blockquote className="whitespace-pre-wrap break-words border-l-2 pl-3">{citation.evidence.quote}</blockquote>
      <p className="break-words text-muted-foreground">{describeEvidencePosition(citation.evidence)}
        {citation.evidence.fingerprint ? <> · Version <code title={citation.evidence.fingerprint}>{citation.evidence.fingerprint.slice(0, 12)}</code></> : null}</p>
      {citation.line === null ? <p role="status">{corrected
        ? "This quote is from the saved correction revision."
        : "The saved passage is from a different capture or its position is no longer available. This page shows the current transcript."}</p> : null}
    </> : <p role="status">This saved citation is unavailable.</p>}
  </section>;
}
