"use client";

import { useRef, useState } from "react";
import { FormButton } from "@/components/form";
import { ownerMemoryProse } from "@/lib/build/product-memory-api";
import { setupPreview, type SetupPreview, type SetupRequest } from "@/lib/build/pilot/setup-api";
import { useBuildRequests } from "./access-boundary";
import { scopeName } from "./memory-citation";

const editions = ["both", "estio", "substo"] as const;

function Evidence({ release, reference, children }: { release: string; reference: string; children: string }) {
  const [file, section] = reference.split("#");
  const path = file.split("/").map(encodeURIComponent).join("/");
  return <a className="underline" target="_blank" rel="noreferrer"
    href={`https://github.com/substo/estio/blob/${release}/${path}${section ? "#" + encodeURIComponent(section) : ""}`}>{children}</a>;
}

export function PilotSetup({ onFeaturesConfirmed, onDecisionRecorded, populated }: {
  populated?: boolean; onFeaturesConfirmed: () => void; onDecisionRecorded?: () => void;
}) {
  const { pilotSetup, isDenied } = useBuildRequests();
  const [preview, setPreview] = useState<SetupPreview>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const openingButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = useRef(false);
  const recorded=preview?.decisions.filter(item=>preview.approved.includes(item.id)).length??0;
  const remaining=(preview?.decisions.length??0)-recorded;

  async function send(input: SetupRequest) {
    if (pending.current || isDenied()) return;
    pending.current = true;
    setBusy(true);
    setNotice("");
    try {
      const result = setupPreview.parse(await pilotSetup(input));
      setPreview(result);
      if (input.action === "confirm-features") {
        setNotice("Product features confirmed.");
        onFeaturesConfirmed();
      } else if (input.action === "approve-decision") {
        setNotice("Your decision is available in Product guidance.");
        onDecisionRecorded?.();
      }
    } catch {
      if (!isDenied()) setNotice(populated ? "Couldn’t confirm the result. Reopen suggestions to check the saved decisions." :
        "Couldn’t complete pilot setup. Close and reopen setup to check the current records.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <section aria-labelledby={open ? "pilot-setup-heading" : undefined} className="min-w-0 space-y-3">
    {!open ? <FormButton ref={openingButton} size="sm" onClick={() => {
      setOpen(true);
      void send({ action: "preview" });
      requestAnimationFrame(() => heading.current?.focus());
    }}>{populated ? "View suggestions" : "Set up pilot"}</FormButton> : <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="pilot-setup-heading" ref={heading} tabIndex={-1} className="text-lg font-semibold">{populated ? "Suggested product rules" : "Set up the Estio and Substo pilot"}</h2>
        <FormButton size="sm" disabled={busy} onClick={() => {
          setOpen(false);
          setPreview(undefined);
          setNotice("");
          requestAnimationFrame(() => openingButton.current?.focus());
        }}>{populated ? "Close suggestions" : "Close setup"}</FormButton>
      </div>
      {populated && <p className="text-sm text-form-muted">These optional rules guide future answers. Approving a rule starts no work. Open an Ask AI task in Chats to approve its plan.</p>}
      {(busy || notice) && <p role="status">{busy ? (populated ? "Checking product rules…" : "Checking pilot setup…") : notice}</p>}
      {preview && <div className="min-w-0 space-y-3">
        {preview.status === "conflict" && <p role="alert">Existing Product records conflict with this catalog.</p>}
        <details className="space-y-2">
          <summary className="cursor-pointer font-medium">{preview.status === "confirmed" ? "View" : "Review"} {preview.features.length} features</summary>
          {editions.map(app => <div key={app} className="space-y-2 rounded-md border p-3">
            <h3 className="font-medium">{scopeName[app]}</h3>
            <ul className="space-y-2">
              {preview.features.filter(feature => feature.app === app).map(feature => <li key={feature.id}>
                <details>
                  <summary className="cursor-pointer">{feature.name}</summary>
                  <p>{feature.purpose}</p>
                  <p>{feature.observed}</p>
                  {feature.aliases.length > 0 && <p>Aliases · {feature.aliases.join(", ")}</p>}
                  <p className="flex flex-wrap gap-3 text-sm">
                    <Evidence release={preview.release} reference={feature.source}>Shipped source</Evidence>
                    <Evidence release={preview.release} reference={feature.docs}>Product documentation</Evidence>
                  </p>
                </details>
              </li>)}
            </ul>
          </div>)}
        </details>
        {preview.status === "ready" && <FormButton disabled={busy} onClick={() =>
          void send({ action: "confirm-features", digest: preview.digest })}>Confirm {preview.features.length} features</FormButton>}
        <details className="space-y-2" open={preview.status==="confirmed"}>
          <summary className="cursor-pointer font-medium">
            {remaining} {remaining===1?"suggestion":"suggestions"} left · {recorded} recorded
          </summary>
          {preview.status !== "confirmed" && <p>Confirm the features before recording a decision.</p>}
          {preview.decisions.map(decision => <details key={decision.id} className="space-y-2 rounded-md border p-3">
            <summary className="cursor-pointer">{preview.features.find(feature => feature.id === decision.subjectId)?.name}
              {" · "}{scopeName[decision.app]}{preview.approved.includes(decision.id) ? " · Recorded" : ""}
              {preview.decisions.some(other=>other.id!==decision.id && other.subjectId===decision.subjectId && other.app===decision.app) &&
                <span className="mt-1 block text-sm text-form-muted">{decision.text.match(/^.*?\.(?:\s|$)/)?.[0] ?? decision.text}</span>}
            </summary>
            {preview.approved.includes(decision.id) && <p className="text-sm font-medium">Original suggestion. See Product for the decision you recorded.</p>}
            <p>{decision.text}</p>
            <p className="text-sm">{decision.reason}</p>
            <Evidence release={preview.release} reference={decision.reference}>Decision source</Evidence>
            {preview.status === "confirmed" && !preview.approved.includes(decision.id) &&
              <DecisionEntry busy={busy} submit={(text, reason) => send({
                action: "approve-decision", digest: preview.digest, decisionId: decision.id, text, reason,
              })} />}
          </details>)}
        </details>
      </div>}
    </>}
  </section>;
}

function DecisionEntry({ busy, submit }: { busy: boolean; submit: (text: string, reason: string) => Promise<void> }) {
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const [review, setReview] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  if (review) return <div className="space-y-2">
    <h4 ref={heading} tabIndex={-1} className="font-medium">Review your decision</h4>
    <p className="whitespace-pre-wrap">{text}</p>
    <p className="whitespace-pre-wrap">{reason}</p>
    <p className="text-sm">Approval saves your exact words as original feedback and makes this decision active.</p>
    <div className="flex flex-wrap gap-2">
      <FormButton size="sm" disabled={busy} onClick={() => void submit(text, reason)}>Approve my decision</FormButton>
      <FormButton size="sm" disabled={busy} onClick={() => setReview(false)}>Edit my decision</FormButton>
    </div>
  </div>;

  return <form className="grid gap-2" onSubmit={event => {
    event.preventDefault();
    if (ownerMemoryProse.safeParse(text).success && ownerMemoryProse.safeParse(reason).success) {
      setReview(true);
      requestAnimationFrame(() => heading.current?.focus());
    }
  }}>
    <label className="grid gap-1">Your decision
      <textarea className="w-full rounded-md border bg-background p-2" value={text} onChange={event => setText(event.target.value)}
        required maxLength={4000} rows={3} />
    </label>
    <label className="grid gap-1">Your reason
      <textarea className="w-full rounded-md border bg-background p-2" value={reason} onChange={event => setReason(event.target.value)}
        required maxLength={4000} rows={2} />
    </label>
    <FormButton type="submit" className="justify-self-start" size="sm" disabled={busy || !text.trim() || !reason.trim()}>Review my decision</FormButton>
  </form>;
}
