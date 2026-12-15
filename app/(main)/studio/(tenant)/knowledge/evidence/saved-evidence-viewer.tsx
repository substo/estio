import Link from "next/link";
import { knowledgeCitationHref, savedTranscriptHref } from "@/lib/studio/citation-navigation";
import { correctedSpeechPosition, describeEvidencePosition, evidenceUuid, POSITION_LABELS, RELATION_LABELS, type SavedEvidence } from "@/lib/studio/knowledge-evidence-policy";
import { knowledgePasteHref } from "@/lib/studio/knowledge-source-lifecycle-policy";
import { safeStudioSourceUrl } from "@/lib/studio/library-policy";
import { SUBJECT_SOURCE_LABELS, type SubjectSourceKind } from "@/lib/studio/knowledge-subject-sources-policy";
import { EvidenceBackButton } from "./evidence-link";

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

/**
 * One saved citation, the same everywhere: the exact quote, how it relates to the Statement, the source and when it was
 * captured, the source version, and the position to the precision that was recorded. The quote comes from the saved
 * citation, never from today's source, so a removed original or a newer edition changes nothing here.
 */
export function SavedEvidenceViewer({ evidence, backHref, embedded = false }: {
  evidence: SavedEvidence; backHref?: string | null; embedded?: boolean;
}) {
  const Title = embedded ? "h2" : "h1";
  const position = describeEvidencePosition(evidence);
  const kind = evidence.source.kind && evidence.source.kind in SUBJECT_SOURCE_LABELS ? SUBJECT_SOURCE_LABELS[evidence.source.kind as SubjectSourceKind] : "Saved source";
  const url = evidence.source.removed ? null : safeStudioSourceUrl(evidence.source.url);
  const { type, transcriptionId, frameIndex } = evidence.position;
  const slide = !evidence.source.removed && type === "ocr" && typeof transcriptionId === "string" && evidenceUuid.test(transcriptionId)
    && typeof frameIndex === "number" && Number.isInteger(frameIndex) && frameIndex >= 0 && frameIndex <= 199
    ? `/studio/video-frames/${transcriptionId}/${frameIndex}` : null;
  const correctedRecord = evidence.positionStatus === "verified_native" && correctedSpeechPosition(evidence.position)
    && typeof evidence.position.recordId === "string"
    && evidenceUuid.test(evidence.position.recordId) ? evidence.position.recordId : null;
  const library = correctedRecord ? savedTranscriptHref(correctedRecord, evidence)
    : !evidence.source.removed && evidence.source.recordId
    ? type === "speech"
      ? savedTranscriptHref(evidence.source.recordId, evidence)
      : knowledgeCitationHref(evidence.source.recordId, evidence.evidenceId)
    : null;
  const paste = !evidence.source.removed && evidence.subjectId && evidence.source.pasteId
    ? knowledgePasteHref(evidence.subjectId, evidence.source.pasteId,
      typeof evidence.position.ordinal === "number" ? evidence.position.ordinal : 0)
    : null;
  const captured = evidence.capturedAt ? new Date(evidence.capturedAt) : null;
  const originalMissing = evidence.source.removed || !evidence.source.originalSaved;
  return <article aria-label="Saved evidence" className="space-y-4" data-testid="saved-evidence">
    <header className="space-y-1">
      <p className="text-sm text-muted-foreground">{RELATION_LABELS[evidence.relation] ?? RELATION_LABELS.unspecified} · {kind}</p>
      <Title className="text-2xl font-semibold tracking-tight [overflow-wrap:anywhere]">{evidence.source.name ?? "Saved source"}</Title>
    </header>
    {evidence.historical && <p role="status" className="studio-chip" data-testid="evidence-historical">
      Earlier revision {evidence.revision}. The current revision is {evidence.headRevision}.</p>}
    <blockquote className="whitespace-pre-wrap break-words rounded-lg border-l-2 bg-card p-4 leading-relaxed" data-testid="evidence-quote">{evidence.quote}</blockquote>
    {originalMissing && <p role="status" className="text-sm" data-testid="evidence-original-missing">
      {evidence.source.removed ? "The original item was removed." : "The original text is no longer saved."} This quote, source name and position come from the saved citation.</p>}
    {(evidence.positionStatus === "unverified" || evidence.positionStatus === "quote_only") && <p role="status" className="text-sm" data-testid="evidence-position-unverified">
      {evidence.positionStatus === "unverified"
        ? `The position in the source is not verified${evidence.positionReason ? `: ${evidence.positionReason}` : ""}.`
        : "Only the saved quote is available. The position in the source was not recorded."}</p>}
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
      <dt className="text-muted-foreground">Relation</dt><dd>{RELATION_LABELS[evidence.relation] ?? RELATION_LABELS.unspecified}</dd>
      <dt className="text-muted-foreground">Source</dt><dd className="[overflow-wrap:anywhere]">{evidence.source.name ?? "Saved source"} · {kind}</dd>
      <dt className="text-muted-foreground">Captured</dt><dd>{captured ? <time dateTime={captured.toISOString()}>{dateFormat.format(captured)}</time> : "Date not recorded"}</dd>
      <dt className="text-muted-foreground">Source version</dt><dd>{evidence.fingerprint ? <code title={evidence.fingerprint}>{evidence.fingerprint.slice(0, 12)}</code> : "Not recorded"}</dd>
      <dt className="text-muted-foreground">Position</dt><dd>{position ?? "Not recorded"} · {POSITION_LABELS[evidence.positionStatus]}</dd>
      <dt className="text-muted-foreground">Authority</dt><dd className="capitalize">{evidence.authority ?? "Not recorded"}</dd>
    </dl>
    <section aria-label="Statement at this revision" className="space-y-1">
      <h2 className="text-sm font-medium text-muted-foreground">Statement, revision {evidence.revision}</h2>
      <p className="whitespace-pre-wrap break-words">{evidence.statementText}</p>
    </section>
    {!embedded && <div className="flex flex-wrap items-center gap-4 text-sm">
      <EvidenceBackButton fallbackHref={backHref ?? "/studio/knowledge"} />
      {evidence.conversationTurnId && <Link className="text-primary hover:underline"
        href={`/studio/knowledge/subjects/${evidence.subjectId}?chat=${evidence.conversationTurnId}`}>Open original Ask AI message</Link>}
      {paste && <Link className="text-primary hover:underline" href={paste}>Open original paste</Link>}
      {slide && <a className="text-primary hover:underline" href={slide} target="_blank" rel="noopener noreferrer">Open saved slide</a>}
      {library && <Link className="text-primary hover:underline" href={library}>{correctedRecord ? "Open saved transcript quote" : "Open original"}</Link>}
      {!library && url && <a className="text-primary hover:underline" href={url} target="_blank" rel="noopener noreferrer">Open original</a>}
      {evidence.subjectId && <Link className="text-primary hover:underline" href={`/studio/knowledge/subjects/${evidence.subjectId}`}>Open subject</Link>}
    </div>}
  </article>;
}
