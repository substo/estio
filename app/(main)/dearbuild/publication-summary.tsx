"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Field, FormButton, FormDialog } from "@/components/form";
import {
  publicationEdition, publicationSummaryFor,
  type ObservedFeature, type PublicationEdition, type PublicationGap, type PublicationSummary,
} from "@/lib/build/publication-summary-api";

export type PublicationSummaryReader = (edition: PublicationEdition, signal: AbortSignal) =>
  Promise<{ kind: "summary"; value: unknown } | { kind: "denied" }>;

type ReadState =
  | { kind: "idle" | "loading" | "denied" | "invalid-edition" | "invalid-summary" | "unavailable" }
  | { kind: "ready"; summary: PublicationSummary };

type ReaderSession = { lifetime: AbortController; active?: symbol; denied: boolean };

const messages = {
  "possible-impact": "A source change could affect these features.",
  incomplete: "Some links are uncertain.",
  "missing-comparison": "We could not compare these observations.",
  "no-source-change": "We detected no change in the scanned sources.",
};

const gapText: Record<PublicationGap, string> = {
  ambiguous: "Several features could match a page.",
  "link-unknown": "We could not confirm a page link or a feature name.",
  "no-edition-link": "We found no supported feature link for this edition.",
  "link-limit": "The comparison reached its limit for checking links.",
  "trace-limit": "The comparison reached its limit for following source changes.",
  "page-unknown": "We could not identify a page.",
  "no-page-path": "We could not trace a source change to a page.",
  "uncertain-imports": "Some connections between source files may be missing.",
  stylesheet: "Some pages that use changed styles may be missing.",
};

const sides = ["earlier", "later"] as const;
const sideName = { earlier: "Earlier", later: "Later" };
const columns = "grid min-w-0 gap-2 sm:grid-cols-2 sm:gap-4";

export function PublicationSummaryView({ read }: { read: PublicationSummaryReader }) {
  const [open, setOpen] = useState(false);
  const [edition, setEdition] = useState("");
  const [state, setState] = useState<ReadState>({ kind: "idle" });
  const session = useRef<ReaderSession | null>(null);
  const editionField = useRef<HTMLSelectElement>(null);
  const denial = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const next = { lifetime: new AbortController(), denied: false };
    session.current = next;
    setState({ kind: "idle" });
    return () => {
      session.current = null;
      next.lifetime.abort();
    };
  }, [read]);

  const denied = state.kind === "denied";
  useLayoutEffect(() => {
    if (open && denied) denial.current?.focus();
  }, [open, denied]);

  function clear() {
    if (!session.current || session.current.denied) return;
    session.current.active = undefined;
    setState({ kind: "idle" });
  }

  async function load() {
    const current = session.current;
    if (!current || current.denied || current.active) return;
    const selected = publicationEdition.safeParse(edition);
    if (!selected.success) {
      setState({ kind: "invalid-edition" });
      return;
    }

    const request = Symbol();
    current.active = request;
    setState({ kind: "loading" });
    try {
      const result = await read(selected.data, current.lifetime.signal);
      if (session.current !== current || current.denied) return;
      // An obsolete comparison cannot replace the current one. Denial applies to the whole reader session.
      if (result.kind === "denied") {
        current.denied = true;
        current.active = undefined;
        setState({ kind: "denied" });
        return;
      }
      if (current.active !== request) return;
      const parsed = publicationSummaryFor(selected.data).safeParse(result.value);
      setState(parsed.success ? { kind: "ready", summary: parsed.data } : { kind: "invalid-summary" });
    } catch {
      if (session.current === current && current.active === request) setState({ kind: "unavailable" });
    } finally {
      if (current.active === request) current.active = undefined;
    }
  }

  return <FormDialog open={open} onOpenChange={next => {
    if (!next) clear();
    setOpen(next);
  }} title="Compare source changes" description="Choose an edition to compare two saved source observations."
    trigger={<FormButton size="sm" data-publication-summary="">Compare source changes</FormButton>}
    initialFocus={denied ? denial : editionField}>
    {!denied && <div className="flex flex-wrap items-end gap-3">
      <Field label="Edition">
        <select ref={editionField} className="fm-field" value={edition} onChange={event => {
          clear();
          setEdition(event.target.value);
        }}>
          <option value="" disabled>Choose an edition</option>
          <option value="estio">Estio</option>
          <option value="substo">Substo</option>
        </select>
      </Field>
      <FormButton size="sm" disabled={!edition} aria-disabled={state.kind === "loading" || undefined} onClick={() => void load()}>
        {state.kind === "idle" || state.kind === "invalid-edition" ? "Read comparison" : "Refresh comparison"}
      </FormButton>
    </div>}
    <div role="status" className={state.kind === "ready" || state.kind === "loading" ? "text-sm" : "sr-only"}>
      {state.kind === "loading" && "Reading comparison…"}
      {state.kind === "ready" && <p>{messages[state.summary.status]} {state.summary.status === "incomplete" &&
        (state.summary.features.length
          ? "A source change could affect the features shown."
          : "We found no supported feature links in this comparison.")}</p>}
    </div>
    {denied && <p ref={denial} tabIndex={-1} role="alert" className="text-sm">Access to this comparison was denied.</p>}
    {state.kind === "invalid-edition" && <p role="alert" className="text-sm">Choose Estio or Substo.</p>}
    {state.kind === "invalid-summary" && <p role="alert" className="text-sm">The comparison returned an invalid result. Try again.</p>}
    {state.kind === "unavailable" && <p role="alert" className="text-sm">We could not read the comparison. Try again.</p>}
    {state.kind === "ready" && <SummaryDetails summary={state.summary} />}
  </FormDialog>;
}

function SummaryDetails({ summary }: { summary: PublicationSummary }) {
  return <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
    {summary.status !== "missing-comparison" && <>
      <dl className={columns}>
        {sides.map(side => {
          const time = summary[side].observedAt;
          return <div key={side}>
            <dt className="fm-meta">{sideName[side]} observation</dt>
            <dd className="text-sm"><time dateTime={time}>{time.replace("T", " ").replace(/Z$/, " UTC")}</time></dd>
          </div>;
        })}
      </dl>
      {summary.features.length > 0 && <ul aria-label="Features with possible impact" className="space-y-2">
        {/* Each non-interactive row is already grouped by identity. No identity keys come to the browser. */}
        {summary.features.map((feature, index) => <li key={index} className="space-y-2 rounded-xl bg-form-soft p-3">
          <dl className={columns}>
            {sides.map(side => <div key={side}>
              <dt className="fm-meta">{sideName[side]} name</dt>
              <dd className="whitespace-pre-wrap text-sm font-medium">{feature[side]?.name ?? "No supported feature link"}</dd>
            </div>)}
          </dl>
          {feature.earlier && feature.later && feature.earlier.name !== feature.later.name &&
            <p className="fm-meta">The same feature had different names in these observations.</p>}
          <details className="fm-details">
            <summary>Page links and revisions</summary>
            <div className={`${columns} mt-2`}>
              {sides.map(side => <FeatureEvidence key={side} side={side} feature={feature[side]} />)}
            </div>
          </details>
        </li>)}
      </ul>}
      {summary.status === "incomplete" && <section className="space-y-1">
        <h3 className="fm-h3">Coverage gaps</h3>
        <dl className={columns}>
          {sides.map(side => <div key={side}>
            <dt className="fm-meta">{sideName[side]} observation</dt>
            <dd className="text-sm">{summary[side].gaps.length > 0
              ? <ul className="list-disc space-y-1 pl-4">{summary[side].gaps.map(gap => <li key={gap}>{gapText[gap]}</li>)}</ul>
              : "No gaps reported."}</dd>
          </div>)}
        </dl>
      </section>}
    </>}
    <p className="fm-meta">Deployment, app behavior, and links at publication are unknown. We did not assess the owner’s intent.</p>
  </div>;
}

function FeatureEvidence({ side, feature }: { side: typeof sides[number]; feature: ObservedFeature | null }) {
  return <div className="space-y-1">
    <p className="fm-meta">{sideName[side]} observation</p>
    {feature ? <>
      <p className="fm-meta">Product revision {feature.revision}</p>
      <ul className="list-disc space-y-1 pl-4 text-sm">
        {feature.evidence.map(({ source, link }) => <li key={source + link}>
          {source === "page" ? "The page’s own source changed." : "The page uses changed code, directly or through other code."}{" "}
          {link === "owner-described" ? "An owner described the page link." : "The page link was checked."}
        </li>)}
      </ul>
    </> : <p className="text-sm">No supported feature link</p>}
  </div>;
}
