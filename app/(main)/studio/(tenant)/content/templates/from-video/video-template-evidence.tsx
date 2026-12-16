import { evidenceTime } from "@/lib/studio/knowledge-outline";
import type { VideoTemplateResult, VideoTemplateSnapshot } from "@/lib/studio/video-template-policy";

export function VideoTemplateEvidence({ result, snapshot }: { result: VideoTemplateResult; snapshot: VideoTemplateSnapshot }) {
  const units = new Map(snapshot.units.map(unit => [unit.id, unit]));
  const { coverage } = snapshot;
  return <section aria-label="Source evidence" className="fm-panel" style={{ gap: "0.75rem", padding: "1.25rem" }}>
    <h2 className="fm-h3">Source evidence and rationale</h2>
    <p className="fm-meta">{coverage.selectedSpeech} of {coverage.speechUnits} timestamped speech passages
      {coverage.ocrUnits ? ` and ${coverage.selectedOcr} of ${coverage.ocrUnits} saved OCR passages` : " · No OCR passages"}</p>
    {coverage.selectedUnits < coverage.totalUnits ? <p className="fm-meta">This review used a sample across the source timeline.</p> : null}
    {result.beats.length ? <ol className="fm-body" style={{ listStyle: "decimal", paddingLeft: "1.25rem", display: "grid", gap: "0.5rem" }}>
      {result.beats.map((beat, index) => <li className="break-words" key={index}>
        <details className="fm-details">
          <summary>{beat.name}</summary>
          <p style={{ marginTop: "0.5rem" }}>{beat.rationale}</p>
          <ul style={{ display: "grid", gap: "0.5rem", marginTop: "0.5rem" }}>
            {beat.citations.map((citation, i) => {
              const unit = units.get(citation.unitId);
              if (!unit) return null;
              return <li key={i} className="fm-quote">
                <p className="fm-h4">{evidenceTime(unit.startSeconds, unit.endSeconds)} · {unit.evidenceType === "ocr" ? "On-screen text (OCR)" : "Speech"}</p>
                <blockquote className="fm-prose" style={{ margin: 0 }}>{citation.quote}</blockquote>
              </li>;
            })}
          </ul>
        </details>
      </li>)}
    </ol> : <p className="fm-body">Studio could not identify a supported writing beat in the supplied evidence.</p>}
    {result.limitations.length ? <div style={{ display: "grid", gap: "0.25rem" }}>
      <h3 className="fm-h4">Coverage and interpretation notes</h3>
      <ul className="fm-body" style={{ listStyle: "disc", paddingLeft: "1.25rem", display: "grid", gap: "0.25rem", overflowWrap: "anywhere" }}>{result.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul>
    </div> : null}
  </section>;
}
