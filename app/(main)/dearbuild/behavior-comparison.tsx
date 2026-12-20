"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Field, FormButton, FormDialog } from "@/components/form";
import { behaviorComparisonFor, type BehaviorComparison } from "@/lib/build/behavior-comparison-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import type { BehaviorComparisonSession } from "./behavior-comparison-reader";
import { useIdentity } from "./identity-session";
import { editionName, selectTalkSubject } from "./talk-selection";

type Edition = BehaviorComparison["edition"];
type Read =
  | { kind: "idle" | "loading" | "missing" | "invalid" | "failed" | "changed" }
  | { kind: "ready"; comparison: BehaviorComparison };

function importSubject(node: WorkspaceNode | undefined, app?: Edition) {
  if (node?.spec.kind !== "feature" || node.spec.primaryArea !== "Studio") return;
  return selectTalkSubject(node, app);
}

export function BehaviorComparisonAction({ node, app, session, navigation }: {
  node: WorkspaceNode; app?: Edition; session: BehaviorComparisonSession; navigation: symbol;
}) {
  const { currentNode } = useIdentity();
  const subject = node.id === session.subjectId ? importSubject(node, app) : undefined;
  const fixed = subject?.edition;
  const { request, denied } = session;
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<Edition>();
  const [state, setState] = useState<Read>({ kind: "idle" });
  const pending = useRef<symbol | undefined>(undefined);
  const opener = useRef<HTMLButtonElement>(null);
  const row = useRef<HTMLButtonElement | null>(null);
  const editionField = useRef<HTMLSelectElement>(null);
  const readButton = useRef<HTMLButtonElement>(null);
  const denial = useRef<HTMLParagraphElement>(null);
  const edition = fixed ?? choice;
  const revision = subject?.revision;
  const scope = subject?.availableIn;

  useLayoutEffect(() => {
    setChoice(undefined);
    setState({ kind: "idle" });
    if (opener.current?.getAttribute("aria-expanded") === "true") {
      (editionField.current ?? readButton.current)?.focus({ preventScroll: true });
    }
    return () => { pending.current = undefined; };
  }, [node.id, revision, scope, app, request, navigation]);

  useLayoutEffect(() => {
    if (denied) {
      pending.current = undefined;
      setState({ kind: "idle" });
      denial.current?.focus();
    }
  }, [denied, open]);

  if (!subject) return null;

  async function load() {
    if (!edition || !subject || denied || pending.current) return;
    const isCurrent = () => {
      const current = importSubject(currentNode(subject.id), edition);
      return current?.id === subject.id && current.revision === subject.revision &&
        current.availableIn === subject.availableIn && current.edition === edition;
    };
    setState({ kind: "loading" });
    if (!isCurrent()) {
      setState({ kind: "changed" });
      return;
    }
    const token = Symbol();
    pending.current = token;
    try {
      const reply = await request(edition, subject.revision);
      if (pending.current !== token) return;
      if (!isCurrent()) {
        setState({ kind: "changed" });
      } else if (reply?.kind === "comparison" && reply.value === null) {
        setState({ kind: "missing" });
      } else if (reply?.kind === "comparison") {
        const parsed = behaviorComparisonFor(edition, subject.revision).safeParse(reply.value);
        setState(parsed.success ? { kind: "ready", comparison: parsed.data } : { kind: "invalid" });
      } else {
        setState({ kind: "invalid" });
      }
    } catch {
      if (pending.current === token) setState({ kind: isCurrent() ? "failed" : "changed" });
    } finally {
      if (pending.current === token) pending.current = undefined;
    }
  }

  return <FormDialog open={open} onOpenChange={next => {
    pending.current = undefined;
    setState({ kind: "idle" });
    setChoice(undefined);
    if (next) row.current = opener.current?.closest("li")?.querySelector("button") ?? null;
    setOpen(next);
  }} title="Compare import behavior"
    description={`${subject.name}${fixed ? ` · ${editionName[fixed]}` : ""}. Compare the approved sample with a local Studio test.`}
    trigger={<FormButton ref={opener} size="sm" data-behavior-comparison="">Compare import behavior</FormButton>}
    initialFocus={denied ? denial : fixed ? readButton : editionField}
    onCloseAutoFocus={event => {
      const previous = [opener.current, row.current, document.getElementById("product-heading")].find(node => node?.isConnected);
      if (previous) { event.preventDefault(); previous.focus({ preventScroll: true }); }
    }} wide>
    {denied ? <p ref={denial} tabIndex={-1} role="alert">Access to this import comparison was denied.</p> : <>
      <div className="flex flex-wrap items-end gap-3">
        {!fixed && <Field label="Edition">
          <select ref={editionField} className="fm-field" value={choice ?? ""} onChange={event => {
            setChoice(event.target.value === "estio" ? "estio" : event.target.value === "substo" ? "substo" : undefined);
            pending.current = undefined;
            setState({ kind: "idle" });
          }}>
            <option value="" disabled>Choose an edition</option>
            <option value="estio">Estio</option>
            <option value="substo">Substo</option>
          </select>
        </Field>}
        <FormButton ref={readButton} size="sm" disabled={!edition} aria-disabled={state.kind === "loading" || undefined}
          onClick={() => void load()}>{state.kind === "ready" ? "Refresh comparison" : "Read comparison"}</FormButton>
      </div>
      {state.kind === "loading" && <p role="status">Reading import comparison…</p>}
      {state.kind === "missing" && <p role="status">There is no comparison evidence for this edition and Product revision.</p>}
      {state.kind === "invalid" && <p role="alert">The comparison returned an invalid result. Try again.</p>}
      {state.kind === "failed" && <p role="alert">Couldn’t read the comparison. Try again.</p>}
      {state.kind === "changed" && <p role="status">The Product record changed. Read the comparison again after Product refreshes.</p>}
      {state.kind === "ready" && <Comparison comparison={state.comparison} />}
    </>}
  </FormDialog>;
}

const statusText = {
  agreement: "Matches the sample",
  conflict: "Differs from the sample",
  unspecified: "No preference to compare",
  unavailable: "Evidence incomplete",
};
const columns = "grid min-w-0 gap-2 sm:grid-cols-2 sm:gap-4";

function row<Outcome extends string>(
  label: string,
  criterion: { preference: Outcome | "unspecified" | "unavailable"; observed: Outcome | "unavailable"; status: keyof typeof statusText },
  text: Record<Outcome, [preference: string, observation: string]>,
) {
  const { preference, observed, status } = criterion;
  return {
    label, status,
    approved: preference === "unavailable" ? "Approved sample evidence is unavailable."
      : preference === "unspecified" ? "The sample gives no preference." : text[preference][0],
    found: observed === "unavailable" ? "No local result is available." : text[observed][1],
  };
}

function Comparison({ comparison }: { comparison: BehaviorComparison }) {
  const { edition, subjectRevision, guidance, test, newRequest, sameKeyRetry, review } = comparison;
  const rows = [
    row("Add the same video again", newRequest.source, {
      reuse: ["Reuse the existing source.", "Studio reused the original source."],
      separate: ["Create a separate source for each import.", "Studio created a separate source."],
    }),
    row("Human notes on the original source", newRequest.notes, {
      retained: ["Keep the original notes.", "Studio kept the exact notes."],
      changed: ["Change the original notes.", "The original notes changed."],
    }),
    row("Retry the same request", sameKeyRetry, {
      unchanged: ["Keep the saved record unchanged.", "Studio returned the same record and left the checked fields unchanged."],
      changed: ["Change the saved record.", "The saved record or its checked fields changed."],
    }),
  ];

  return <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
    <p className="fm-meta">{editionName[edition]} · Import video · Product revision {subjectRevision}</p>
    <p className="text-sm">The test checked saved Studio sources and notes. What’s deployed and how the live app behaves are unknown.</p>
    <ul aria-label="Import behavior comparison" className="space-y-2">
      {rows.map(({ label, status, approved, found }) => <li key={label} className="space-y-2 rounded-xl bg-form-soft p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h3 className="fm-h3">{label}</h3>
          <span className="fm-meta">{statusText[status]}</span>
        </div>
        <dl className={columns}>
          <div><dt className="fm-meta">Approved sample</dt><dd className="text-sm">{approved}</dd></div>
          <div><dt className="fm-meta">Local Studio test</dt><dd className="text-sm">{found}</dd></div>
        </dl>
      </li>)}
    </ul>
    <dl className={`${columns} text-sm`}>
      <div>
        <dt className="fm-meta">Sample decision and feedback</dt>
        <dd>{guidance ? <>Decision revision {guidance.decisionRevision} · Original feedback revision {guidance.feedbackRevision}</>
          : "No approved sample citation is available."}</dd>
      </div>
      <div>
        <dt className="fm-meta">Local Studio test citation</dt>
        <dd>{test ? <>PostgreSQL test · Importer <code>{test.sourceRevision}</code> · Test <code>{test.testRevision}</code></>
          : "No local test citation is available."}</dd>
      </div>
    </dl>
    {review === "advisory" && <details className="fm-details">
      <summary>Review difference</summary>
      <div className="mt-2 space-y-2 text-sm">
        <p>These test results differ from the approved sample:</p>
        <ul className="list-disc space-y-1 pl-4">
          {rows.filter(item => item.status === "conflict").map(item => <li key={item.label}>{item.label}</li>)}
        </ul>
        <p>The approved sample decision stays as recorded. This review is read-only.</p>
      </div>
    </details>}
  </div>;
}
