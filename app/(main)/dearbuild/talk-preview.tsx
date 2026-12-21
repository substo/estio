"use client";

import type { LibraryCheck } from "@/lib/build/library-check-api";
import { checkedRule } from "@/lib/build/library-owner-check-api";
import { LibrarySample } from "./library-sample";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { ownerBriefingPreview, ownerBriefingPreviewRequest, type OwnerBriefingPreview } from "@/lib/build/briefing-preview-api";
import { briefingLimits } from "@/lib/build/briefing-query";
import type { OverviewCitation } from "@/lib/build/product-overview-api";
import { Citation, scopeName } from "./memory-citation";
import { memoryError, type ProductMemorySession } from "./product-memory";
import { editionName, type TalkSelection } from "./talk-selection";
import { btn } from "./ui";

type Props = {
  text: string;
  selection?: TalkSelection;
  stale: boolean;
  rejected: boolean;
  sending: boolean;
  session: ProductMemorySession;
  isCurrentView: () => boolean;
  review: (id: string) => void;
  reject: (selection: TalkSelection) => void;
};
type Edition = NonNullable<TalkSelection["edition"]>;
type Result = { status: "loading" } | { status: "error"; message: string } |
  { status: "ready"; preview: OwnerBriefingPreview };
type Subject = Extract<OwnerBriefingPreview, { subject: unknown }>["subject"];
const questionLimit = briefingLimits.questionCodeUnits;
const unavailable = "Couldn’t load the guidance preview. Try again.";
const invalid = "DearBuild rejected this preview. Check the question and edition before trying again.";
const prose = "whitespace-pre-wrap [overflow-wrap:anywhere]";
const detail = "cursor-pointer rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2";

function subjectIsCurrent(session: ProductMemorySession, subject: Subject) {
  const { id, revision, kind, app, name, scope } = subject;
  return session.targetIsCurrent({ subjectId: id, nodeRevision: revision, kind, app }, { name, availableIn: scope });
}

function matches(preview: OwnerBriefingPreview, app: Edition, selection?: TalkSelection) {
  if (preview.match === "none") return !selection || preview.status === "unavailable";
  const { subject } = preview;
  if (subject.app !== app) return false;
  if (!selection) return preview.match === "advisory";
  return preview.match === "explicit" && subject.id === selection.id && subject.revision === selection.revision &&
    subject.name === selection.name && subject.kind === selection.kind && subject.scope === selection.availableIn;
}

export function TalkPreview(props: Props) {
  const [open, setOpen] = useState(false);
  const [refused, setRefused] = useState<string>();
  const controls = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const disabledNotice = useRef<HTMLParagraphElement>(null);
  const disabled = props.session.disabled;
  useLayoutEffect(() => {
    if (!disabled) return;
    setRefused(undefined);
    disabledNotice.current?.focus();
  }, [disabled]);
  function close() {
    setOpen(false);
    opener.current?.focus();
  }
  if (disabled) return open && <p ref={disabledNotice} tabIndex={-1} role="status" className="text-sm text-muted-foreground">Guidance preview is unavailable.</p>;
  return <div className="min-w-0 space-y-2">
    <button ref={opener} type="button" className={btn} aria-expanded={open} aria-controls={open ? controls : undefined}
      onClick={() => open ? close() : setOpen(true)}>Preview guidance</button>
    {open && <PreviewPanel {...props} id={controls} close={close} refused={refused} setRefused={setRefused} />}
  </div>;
}

function PreviewPanel({ text, selection, stale, rejected, sending, session, isCurrentView, review, reject,
  id, close, refused, setRefused }: Props & {
  id: string; close: () => void; refused?: string; setRefused: (input: string) => void;
}) {
  const [edition, setEdition] = useState<Edition>();
  const [shortQuestion, setShortQuestion] = useState("");
  const [result, setResult] = useState<Result>();
  const active = useRef<symbol | null>(null);
  const panel = useRef<HTMLElement>(null);
  const long = text.length > questionLimit;
  const question = long ? shortQuestion : text;
  const app = selection ? selection.edition : edition;
  const target = selection && {
    subjectId: selection.id, nodeRevision: selection.revision, kind: selection.kind, app: app ?? selection.availableIn,
  };
  const needsReview = !!selection && (!!target && !session.targetIsCurrent(target, selection) || rejected || stale);
  const input = ownerBriefingPreviewRequest.safeParse({
    action: "preview", app, question,
    ...(selection && { selection: { id: selection.id, revision: selection.revision, app } }),
  });
  const signature = input.success ? JSON.stringify(input.data) : undefined;
  const blocked = refused !== undefined && refused === signature;
  const outdated = result?.status === "ready" && "subject" in result.preview && !subjectIsCurrent(session, result.preview.subject);
  useLayoutEffect(() => {
    setResult(undefined);
    return () => { active.current = null; };
  }, [text, question, app, selection, needsReview, sending]);
  useLayoutEffect(() => {
    if (outdated) setResult({ status: "error", message: "Product changed. Check the guidance again." });
  }, [outdated]);
  useLayoutEffect(() => {
    const first = panel.current?.querySelector<HTMLElement>("[data-preview-focus]");
    first?.focus();
  }, []);

  async function run() {
    if (!input.success || !signature || active.current || sending || needsReview || blocked ||
        !session.canRequest() || !isCurrentView()) return;
    if (target && !session.targetIsCurrent(target, selection)) return;
    const token = Symbol();
    active.current = token;
    const current = () => active.current === token && isCurrentView() && session.canRequest() &&
      (!target || session.targetIsCurrent(target, selection));
    setResult({ status: "loading" });
    try {
      // Discard obsolete evidence locally. A late denial still belongs to the session.
      const value = await session.request(input.data);
      if (!current()) return;
      const parsed = ownerBriefingPreview.safeParse(value);
      if (!parsed.success || !matches(parsed.data, input.data.app, selection) ||
          ("subject" in parsed.data && !subjectIsCurrent(session, parsed.data.subject))) {
        setResult({ status: "error", message: unavailable });
        return;
      }
      setResult({ status: "ready", preview: parsed.data });
    } catch (error) {
      if (!current()) return;
      if (selection && memoryError(error, 409, "Product memory conflict")) {
        reject(selection);
        void session.refreshProduct();
      } else if (memoryError(error, 400, "Invalid product memory request")) {
        setRefused(signature);
        setResult(undefined);
      } else setResult({ status: "error", message: unavailable });
    } finally {
      if (active.current === token) active.current = null;
    }
  }

  return <section ref={panel} id={id} aria-label="Guidance preview" className="space-y-2 rounded-lg bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
    {!selection && <label className="block space-y-1">
      <span>Preview edition</span>
      <select className="fm-field block !min-h-8 !w-auto" value={edition ?? ""} data-preview-focus
        onChange={event => {
          const value = event.target.value;
          if (value === "estio" || value === "substo") setEdition(value);
        }}>
        <option value="" disabled>Choose an edition</option>
        <option value="estio">Estio</option>
        <option value="substo">Substo</option>
      </select>
    </label>}
    {selection && !app && <p tabIndex={-1} data-preview-focus>Choose an edition for the Product subject.</p>}
    {long && <>
      <p>Preview accepts up to {questionLimit} characters. Your full message is unchanged.</p>
      <label className="block space-y-1">
        <span>Shorter question for preview only</span>
        <textarea className="fm-field block" rows={2} maxLength={questionLimit} value={shortQuestion}
          data-preview-focus={selection && app ? "" : undefined} onChange={e => setShortQuestion(e.target.value)} />
      </label>
    </>}
    {!ownerBriefingPreviewRequest.shape.question.safeParse(question).success && <p className="text-muted-foreground">
      {question.trim() ? "Correct the preview question before continuing." : "Enter a question to preview guidance."}
    </p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={btn} data-preview-focus={selection && app && !long ? "" : undefined}
        aria-disabled={!input.success || needsReview || blocked || sending || result?.status === "loading"}
        onClick={() => void run()}>Run preview</button>
      <button type="button" className={btn} onClick={close}>Close preview</button>
    </div>
    {needsReview && selection ? <div className="space-y-2">
      <p role="alert">Review the current Product record and select it again to preview its guidance.</p>
      {!stale && <button type="button" className={btn} disabled={sending} onClick={() => review(selection.id)}>Review subject in Product</button>}
    </div> : blocked ? <p role="alert">{invalid}</p> :
      result?.status === "loading" ? <p role="status">Checking guidance…</p> :
      result?.status === "error" ? <p role="alert">{result.message}</p> :
      result?.status === "ready" && !outdated && app &&
        <PreviewEvidence preview={result.preview} app={app} shortQuestion={long ? question : undefined} review={review} />}
  </section>;
}

const reasons = {
  "no-accepted-memory": "No accepted guidance was found in the selected scopes. Other constraints can still apply.",
  "shared-overlap": "Shared and edition guidance can conflict. Review both scopes. Neither takes priority here.",
  omissions: "Some accepted guidance was withheld or exceeded a size limit.",
  "no-match": "No subject matched this question. Other guidance can exist.",
  weak: "The match was weak. Clarify the question or review a subject in Product.",
  ambiguous: "The question matched more than one subject. Clarify it or review a subject in Product.",
  identity: "The subject identity needs review in Product. Clarify the question or select a reviewed subject.",
  "identity-limit": "The subject lookup reached its identity limit.",
  "history-limit": "The subject history reached its lookup limit.",
  "link-limit": "The subject lookup reached its link limit.",
  "search-limit": "The question reached its search limit.",
};
const workReasons = {
  links: "Some work links need review. Only verified links appear here.",
  limit: "The work lookup reached its limit.",
  withheld: "Some work references were withheld.",
};
const stages = {
  proposal: "Pending proposal", queued: "Queued", "in-progress": "In progress", stopping: "Stopping",
  blocked: "Blocked", "awaiting-review": "Awaiting review",
};

export function PreviewEvidence({ preview, app, shortQuestion, review, openCitation, check }: {
  check?: LibraryCheck;
  preview: OwnerBriefingPreview; app: Edition; shortQuestion?: string;
  review?: (id: string) => void; openCitation?: (citation: OverviewCitation) => void;
}) {
  const { openWork } = preview;
  const subject = "subject" in preview ? preview.subject : undefined;
  return <div className="space-y-3 border-t border-form-line pt-2">
    <h3 role="status" className="font-semibold">Guidance preview · {editionName[app]}</h3>
    {shortQuestion && <div>
      <p className="font-medium">Question used for this preview</p>
      <p className={prose}>{shortQuestion}</p>
    </div>}
    {subject && <div className="space-y-1">
      <p className="font-medium">{preview.match === "advisory" ? "Suggested subject" : "Reviewed subject"} · {subject.name}</p>
      {preview.match === "advisory" && review && <>
        <p>Review this suggestion in Product to attach a subject to your draft.</p>
        <button type="button" className={btn} onClick={() => review(subject.id)}>Review suggestion in Product</button>
      </>}
      <details>
        <summary className={detail}>Product reference</summary>
        <p>{scopeName[subject.scope]} {subject.kind} · Product revision {subject.revision}</p>
        <p className="font-mono text-xs">Subject {subject.id}</p>
      </details>
    </div>}
    {preview.reason && <p>{reasons[preview.reason]}</p>}
    {preview.status === "unavailable" && <p>No partial ranking or guidance is available.</p>}
    {"scopes" in preview && <div className="space-y-2">
      <h4 className="font-semibold">Approved guidance</h4>
      {preview.scopes.map(scope => <div key={scope.app} className="space-y-1">
        <h5 className="font-medium">{scope.app === "both" ? "Shared guidance" : `${editionName[scope.app]} edition guidance`}</h5>
        {scope.accepted.length > 0 ? <ul className="space-y-2">{scope.accepted.map(unit =>
          <li key={unit.citation.recordId} className="space-y-1 rounded-md bg-form-surface p-2">
            <p className="text-xs text-muted-foreground">{unit.kind === "decision" ? "Decision" : "Goal"}</p>
            <p className={prose}>{unit.text}</p>
            {check && checkedRule(unit, check) && <LibrarySample check={check} />}
            <details>
              <summary className={detail}>Reason and citations</summary>
              <p className={prose}>{unit.reason}</p>
              <Citation label="Accepted revision" citation={unit.citation} open={openCitation} />
              <Citation label="Original feedback" citation={unit.feedbackCitation} open={openCitation} />
            </details>
          </li>)}</ul> : <p>No approved guidance appears in this scope.</p>}
        {scope.omitted > 0 && <p>{scope.omitted} accepted {scope.omitted === 1 ? "item omitted" : "items omitted"}.</p>}
      </div>)}
    </div>}
    <div className="space-y-1">
      <h4 className="font-semibold">Open work</h4>
      <p>{openWork.status === "unknown" ? "Open work is unknown." :
        openWork.status === "review" ? workReasons[openWork.reason] : "These work links passed verification. More work can exist."}</p>
      {"items" in openWork && openWork.items.length > 0 && <ul className="space-y-1">{openWork.items.map(item => <li key={item.jobId}>
        <details>
          <summary className={detail}>{stages[item.stage]} · Work reference</summary>
          <p>Ledger revision {item.revision}</p>
          <p className="font-mono text-xs">Job {item.jobId}</p>
        </details>
      </li>)}</ul>}
    </div>
    {preview.incomplete && <p className="font-medium">This preview is incomplete.</p>}
    {!check && <p className="text-muted-foreground">Release status is unknown. Implementation is unverified.</p>}
  </div>;
}
