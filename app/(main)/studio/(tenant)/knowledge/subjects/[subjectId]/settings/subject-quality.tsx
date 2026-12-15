"use client";

import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { SubjectQualityReport } from "@/lib/studio/knowledge-quality";
import type { loadSubjectQuality } from "./subject-quality-action";

const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const number = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const dollars = new Intl.NumberFormat("en", { style: "currency", currency: "USD", maximumFractionDigits: 6 });
const value = (n: number | null) => n === null ? "Unavailable" : number.format(n);
const fraction = (n: number, total: number) => total ? `${value(n)} of ${value(total)}` : "Unavailable";
const rate = (n: number, total: number) => total
  ? `${fraction(n, total)} (${value(100 * n / total)}%)` : "Unavailable";

function Measures({ title, children }: { title: string; children: ReactNode }) {
  return <section className="space-y-2 border-t pt-3">
    <h3 className="font-semibold">{title}</h3>
    <dl className="space-y-2 text-sm">{children}</dl>
  </section>;
}

function Measure({ label, children }: { label: string; children: ReactNode }) {
  return <div className="grid gap-x-4 gap-y-0.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="break-words">{children}</dd>
  </div>;
}

export function QualityReportBody({ report }: { report: SubjectQualityReport }) {
  const { jobs, review, effects, citations, coverage, maintenance, structure, checks, usage, spending, videos } = report;
  const decided = review.humanKept + review.humanEdited + review.humanSkipped;
  const evaluatedPositions = citations.verified + citations.unverified;
  const videoRate = videos.matchedSeconds && videos.matchedTokens !== null
    ? value(3600 * videos.matchedTokens / videos.matchedSeconds) : "Unavailable";
  const empty = !jobs.total && !review.changes && !structure?.changes && !checks.jobs && !spending?.settled && !spending?.unresolved;
  return <div className="space-y-4">
    <p className="text-sm text-muted-foreground">
      Last 30 days, {date.format(new Date(report.from))} to {date.format(new Date(report.through))} UTC.
      Counts use currently accessible shared sources. Some totals use jobs created in this period, others use decision dates.
    </p>
    {empty && <p className="text-sm">No reportable activity in this period.</p>}
    {!empty && <>
      <Measures title="Review and changes">
        <Measure label="Human Review decisions">{value(decided)} ({review.humanKept} kept, {review.humanEdited} edited, {review.humanSkipped} skipped)</Measure>
        <Measure label="Edited or skipped">{rate(review.humanEdited + review.humanSkipped, decided)}</Measure>
        <Measure label="Automatic applications">{value(review.automatic)} ({review.autoAdd} added, {review.autoConfirm} confirmed)</Measure>
        <Measure label="Automatic applications reversed">{rate(review.autoUndone, review.automatic)}</Measure>
        <Measure label="Human decisions reversed">{value(review.humanUndone)}</Measure>
        <Measure label="Pending from this period">{value(review.pending)} ({review.conflicts} disputes)</Measure>
        <Measure label="Other dismissals">{value(review.otherDismissed)}</Measure>
        <Measure label="Recorded changes and reversals">{value(review.changes)}</Measure>
        <Measure label="Revision effects and distinct Statements">{value(effects.effects)} effects on {value(effects.statements)} {effects.statements === 1 ? "Statement" : "Statements"}</Measure>
        <Measure label="Your active editorial source units">{value(report.editorialUnits)}</Measure>
      </Measures>
      <Measures title="Source and citation checks">
        <Measure label="Source units checked in successful jobs">{rate(coverage.checked ?? 0, coverage.units ?? 0)}</Measure>
        <Measure label="Successful source jobs without a unit denominator">{value(coverage.unknownSourceRuns)}</Measure>
        <Measure label="Exact citation positions rechecked">{rate(citations.verified, evaluatedPositions)}</Measure>
        <Measure label="Readable citation rows without a position result">{value(citations.total - evaluatedPositions)}</Measure>
        <Measure label="Claim support in accepted Statements">Unmeasured</Measure>
      </Measures>
      <Measures title="Maintenance and recovery">
        {maintenance && <>
          <Measure label="Outline comparisons">{value(maintenance.total)} ({maintenance.scheduled} scheduled)</Measure>
          <Measure label="Comparison outcomes">
            {maintenance.unchanged} unchanged, {maintenance.pending} pending, {maintenance.applied} applied,
            {" "}{maintenance.dismissed} dismissed, {maintenance.stale} stale, {maintenance.failed} failed,
            {" "}{maintenance.cancelled} cancelled, {maintenance.inProgress} queued or running
          </Measure>
        </>}
        {!maintenance && <Measure label="Outline comparisons">Unavailable</Measure>}
        <Measure label="Watched source rechecks completed">{fraction(checks.finished, checks.jobs)} jobs for {checks.facts} fact checks</Measure>
        <Measure label="Topic structure changes">{structure
          ? `${value(structure.changes)} (${structure.automatic} automatic, ${structure.approved} approved in maintenance, ${structure.undone} reversed)`
          : "Unavailable"}</Measure>
        {structure && <Measure label="Automatic topic changes reversed">{rate(structure.autoUndone, structure.automatic)}</Measure>}
        <Measure label="Unnecessary topic changes">Unmeasured</Measure>
        <Measure label="Learning and comparison jobs">{value(jobs.total)} ({jobs.succeeded} succeeded, {jobs.failed} failed, {jobs.cancelled} cancelled)</Measure>
        <Measure label="Failed jobs among attempted jobs">{rate(jobs.failedAttempted, jobs.attempted)}</Measure>
        <Measure label="Jobs that succeeded after retry">{rate(jobs.recovered, jobs.retried)}</Measure>
        <Measure label="Jobs that succeeded after lease expiry">{rate(jobs.expiredRecovered, jobs.expired)}</Measure>
        <Measure label="Provider-specific failure and recovery">Unmeasured</Measure>
      </Measures>
      <Measures title="Recorded usage and cost">
        <Measure label="Lease receipts with input and output totals">{fraction(usage.measured, usage.leases)}</Measure>
        <Measure label="Attempts without lease receipts">{value(jobs.missingReceipts)}</Measure>
        <Measure label="Recorded input and output tokens">{value(usage.input)} input, {value(usage.output)} output</Measure>
        <Measure label="Recorded cached input">{value(usage.cached)} tokens ({fraction(usage.cachedMeasured, usage.leases)} receipts)</Measure>
        <Measure label="Combined tokens on measured receipts">{value(usage.tokens)}</Measure>
        <Measure label="Tokens charged against allowance">{value(usage.debitedTokens)}</Measure>
        <Measure label="Imported video duration">{videos.seconds === null ? "Unavailable" : `${value(videos.seconds / 3600)} hours`} ({videos.durationKnown} of {videos.total} imports)</Measure>
        <Measure label="Learning tokens per imported video hour">{videoRate}{videos.matched > 0 && ` across ${videos.matched} matched imports`}</Measure>
        <Measure label="Recorded paid synthesis charges">
          {spending ? <>
            {spending.micros === null ? "Unavailable" : dollars.format(spending.micros / 1_000_000)}
            {" "}({spending.settled} settled, {spending.unresolved} unresolved)
          </> : "Unavailable"}
        </Measure>
        <Measure label="Cost per useful change">Unmeasured</Measure>
      </Measures>
    </>}
    <details className="border-t pt-3 text-sm">
      <summary className="cursor-pointer font-medium">Acceptance targets</summary>
      <dl className="mt-2 space-y-2">
        <Measure label="Exact citation positions and source unit coverage">100% each</Measure>
        <Measure label="Cross-Location or unauthorized public disclosure">Zero incidents</Measure>
        <Measure label="Unauthorized paid fallback or duplicate recovery writes">Zero incidents</Measure>
        <Measure label="Duplicate detection and release-state classification">At least 95% each on labeled cases</Measure>
        <Measure label="Supported accepted Statements">At least 98%</Measure>
      </dl>
      <p className="mt-2 text-muted-foreground">Disclosure and recovery-write checks require independent tests. Semantic targets require labeled evaluations.</p>
    </details>
  </div>;
}

export function SubjectQuality({ load }: { load: () => ReturnType<typeof loadSubjectQuality> }) {
  const [state, setState] = useState<{ report: SubjectQualityReport | null } | { error: string }>();
  const request = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);

  async function fetchReport() {
    const id = ++request.current;
    setState(undefined);
    try {
      const result = await load();
      if (request.current === id) setState(result.ok ? { report: result.data } : { error: result.error });
    } catch {
      if (request.current === id) setState({ error: "Studio could not load the quality report." });
    }
  }

  return <Dialog onOpenChange={open => { if (open) void fetchReport(); else request.current++; }}>
    <DialogTrigger asChild>
      <Button type="button" size="sm" variant="outline">Quality report</Button>
    </DialogTrigger>
    <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto sm:max-w-2xl"
      onOpenAutoFocus={event => { event.preventDefault(); heading.current?.focus(); }}>
      <DialogHeader>
        <DialogTitle ref={heading} tabIndex={-1}>Subject quality report</DialogTitle>
        <DialogDescription>Review activity, source checks and recorded usage for this subject.</DialogDescription>
      </DialogHeader>
      {!state ? <p role="status" className="text-sm">Loading report…</p>
        : "error" in state ? <div className="space-y-2">
          <p role="alert" className="text-sm">{state.error}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => { heading.current?.focus(); void fetchReport(); }}>Retry</Button>
        </div>
          : state.report ? <QualityReportBody report={state.report} /> : <p role="status" className="text-sm">The report is unavailable for this subject.</p>}
    </DialogContent>
  </Dialog>;
}
