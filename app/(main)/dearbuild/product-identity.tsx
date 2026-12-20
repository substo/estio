"use client";
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { FormButton } from "@/components/form";
import { featureId, processId } from "@/lib/build/contract";
import { areas, pageName } from "@/lib/build/features";
import { activePage } from "@/lib/build/pages";
import { ownerIdentityRequest, type OwnerIdentityRequest as Command } from "@/lib/build/product-identity-api";
import type { WorkspaceNode } from "@/lib/build/workspace-view";
import { useIdentity, useIdentitySubmission, usePageFeatureComparison } from "./identity-session";
import { pageCreationIsCurrent, pageFeatures, reviewScope } from "./page-feature-review";
import { editionName } from "./talk-selection";

const editions = { ...editionName, both: "Estio and Substo" };
const apps = ["estio", "substo", "both"] as const;
const lines = (text: string) => text.split("\n").map(line => line.trim()).filter(Boolean);
const field = "fm-field mt-1 block !w-full !bg-form-soft";
const button = "max-w-full !whitespace-normal";

function canReview(node: WorkspaceNode) {
  switch (node.spec.kind) {
    case "feature": return featureId.safeParse(node.id).success;
    case "process": return !!node.spec.primaryArea && processId.safeParse(node.id).success;
    case "page": return activePage(node) && !!node.spec.route && /^file-[0-9a-f]{24}$/.test(node.id);
    default: return false;
  }
}

function areaOf(node?: WorkspaceNode) {
  return node && (node.spec.kind === "feature" || node.spec.kind === "process") ? node.spec.primaryArea : undefined;
}

export function IdentityAction({ node }: { node?: WorkspaceNode }) {
  const session = useIdentity();
  const id = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const page = node?.spec.kind === "page";
  const name = !node ? "Assign process" : page ? "Describe missing feature" : areaOf(node) ? "Edit name and aliases" : "Confirm feature";
  const key = JSON.stringify([id, node?.id, node?.revision]);
  const open = session.active === key;
  const previous = useRef(key);
  useLayoutEffect(() => {
    if (previous.current !== key && session.active === previous.current) {
      session.select(null);
      session.setMessage("The record changed. Open it again to review the current revision.");
      opener.current?.focus();
    }
    previous.current = key;
  }, [key, session]);
  if (node && !canReview(node)) return null;
  if (session.disabled) return null;
  function close() {
    session.select(null);
    opener.current?.focus();
  }
  return <div data-identity-editor="" className="min-w-0 max-w-full space-y-2 text-sm [overflow-wrap:anywhere]">
    <FormButton ref={opener} size="sm" variant={node ? "surface" : "secondary"} className={button} aria-controls={open ? id : undefined} aria-expanded={open}
      disabled={!open && session.failed} onClick={() => {
        if (open) close();
        else { session.setMessage(""); session.select(key); }
      }}>{name}</FormButton>
    {open && <div id={id} onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); close(); }
    }} className="max-w-2xl space-y-3 rounded-xl border border-form-line bg-form-surface p-3">
      <Editor node={node} close={close} />
    </div>}
  </div>;
}

function Editor({ node, close }: { node?: WorkspaceNode; close: () => void }) {
  const { data, map, navigation, failed } = useIdentity();
  const submission = useIdentitySubmission(node);
  const comparisonFlow = usePageFeatureComparison();
  const { comparison } = comparisonFlow;
  const { attempt, error, busy } = submission;
  const page = node?.spec.kind === "page" ? node : undefined;
  const record = page ? undefined : node;
  const area = areaOf(record);
  const process = !node || node.spec.kind === "process";
  const [name, setName] = useState(record?.spec.name ?? "");
  const [purpose, setPurpose] = useState("");
  const [app, setApp] = useState(area ? record!.spec.app : "");
  const [primaryArea, setArea] = useState(area ?? "");
  const [retain, setRetain] = useState(false);
  const [aliases, setAliases] = useState("");
  const [keys, setKeys] = useState("");
  const [invalid, setInvalid] = useState("");
  const [review, setReview] = useState<Command>();
  const command = attempt?.command ?? review;
  const title = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const renamed = record && name.trim() !== record.spec.name;
  const assigned = !node ? data.nodes.filter(n => n.spec.kind === "process") : [];
  const existing = page ? [...new Map(pageFeatures(data, page.id).map(f => [f.id, f])).values()] : [];
  const [describing, setDescribing] = useState(() => !existing.length);
  const available = apps.filter(a => !node || node.spec.app === "both" || node.spec.app === a);
  const reviewing = !!command;
  useLayoutEffect(() => {
    if (busy) return;
    if (reviewing || !describing) title.current?.focus();
    else input.current?.focus();
  }, [reviewing, describing, busy, comparison?.kind]);

  function edit() {
    submission.clearError();
    comparisonFlow.reset();
    setReview(undefined);
  }

  function openFeature(id: string) {
    const entry = map.byId.get(id);
    if (entry?.nodeId !== id || entry.kind !== "feature") return;
    close();
    navigation.followEntry(entry);
  }

  function prepare(event: FormEvent) {
    event.preventDefault();
    if (busy || failed || command) return;
    if (!available.some(a => a === app)) return setInvalid("Choose an edition for this record.");
    const subject = { name, app, primaryArea };
    const additions = {
      aliases: [...(renamed && retain ? [record.spec.name] : []), ...lines(aliases)],
      priorKeys: lines(keys),
    };
    const parsed = ownerIdentityRequest.safeParse(page ? {
      ...subject, action: "create-feature-from-page", id: "feature-" + crypto.randomUUID(), purpose,
      pageId: page.id, pageRevision: page.revision,
    } : !node ? {
      ...subject, ...additions, action: "assign-process", id: "op-" + crypto.randomUUID(), revision: 0, purpose,
    } : {
      ...subject, ...additions, action: process ? "edit-process" : "confirm-feature", id: node.id, revision: node.revision,
    });
    if (!parsed.success) return setInvalid(page ? "Check the name, purpose, area and edition." :
      "Check the name, purpose and additions. Use up to 12 aliases and 12 valid keys.");
    if (renamed && !retain && additions.aliases.some(alias => alias.toLowerCase() === record.spec.name.toLowerCase()))
      return setInvalid("Remove the earlier name from new aliases. Use the checkbox to keep it.");
    if (area && !renamed && !additions.aliases.length && !additions.priorKeys.length)
      return setInvalid("Change the name or add an alias or key.");
    setInvalid("");
    setReview(parsed.data);
    if (parsed.data.action === "create-feature-from-page" && reviewScope(data, parsed.data).length)
      void comparisonFlow.compare(parsed.data);
  }

  const compared = comparison?.kind === "ready" ? comparison : undefined;
  const distinct = command?.action === "create-feature-from-page" ?
    command.distinctPurpose?.review ?? compared?.review : undefined;
  const showOutcome = command && (attempt || !comparison || comparison.kind === "ready");

  async function submit(input?: Command) {
    if (!input || attempt || !comparison) return submission.submit(input);
    if (!compared?.confirmed || error) return;
    const parsed = ownerIdentityRequest.safeParse({
      action: "create-feature-from-page", ...compared.review.proposal,
      distinctPurpose: { confirmation: "different-purpose", review: compared.review },
    });
    if (!parsed.success) {
      comparisonFlow.confirm(false);
      return;
    }
    await submission.submit(parsed.data);
  }

  return <>
    <h3 ref={title} tabIndex={-1} className="font-medium">{page ? pageName(page) : record?.spec.name ?? "New background process"}</h3>
    {page && <>
      <p>{page.spec.route}</p>
      {!command && existing.length > 0 && <>
        <FeatureChoices features={existing} openFeature={openFeature} />
        <p>Two buttons can do the same thing. If they do, open the existing feature.</p>
      </>}
      {page.spec.draft?.features.length ? <p>Unconfirmed suggestions · {page.spec.draft.features.map(f => f.name).join(", ")}. Check for duplicates first.</p> : null}
    </>}
    {assigned.length > 0 && !command && <div>
      <p className="font-medium">Existing processes</p>
      <ul className="max-h-36 overflow-y-auto">{assigned.map(n => <li key={n.id}>
        <button className="py-1 text-left underline" onClick={() => {
          const entry = map.byId.get(n.id);
          if (entry) navigation.followEntry(entry);
        }}>{n.spec.name} · {areaOf(n)} · {editions[n.spec.app]}</button>
      </li>)}</ul>
    </div>}
    {record && <p>{record.spec.purpose}</p>}
    {command ? distinct ?
      <div className="space-y-3">
        <div className="grid gap-3 md:grid-cols-2">
          <FeatureChoices features={distinct.features} openFeature={attempt ? undefined : openFeature} />
          <section aria-label="Proposed feature" className="min-w-0 space-y-2 rounded-lg bg-form-soft p-3">
            <h4 className="font-medium">Proposed feature</h4>
            <Review command={command} node={node} />
          </section>
        </div>
        {!attempt && !error && comparison?.kind === "ready" && <>
          <p>Compare what each feature lets people do. If the purpose is the same, open the existing feature. If you are unsure, close this review.</p>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 shrink-0" checked={comparison.confirmed}
            onChange={event => comparisonFlow.confirm(event.target.checked)} />
            This feature has a different purpose from every feature listed above.
          </label>
        </>}
      </div> : <Review command={command} node={node} /> : !describing ?
      <div className="flex flex-wrap gap-2">
        <FormButton size="sm" variant="primary" disabled={failed} onClick={() => setDescribing(true)}>Describe a different purpose</FormButton>
        <FormButton size="sm" onClick={close}>Close</FormButton>
      </div> :
      <form className="space-y-3" onSubmit={prepare}>
        {!record && <p>{page ? "Describe what this feature lets people do. You can record feedback after confirmation." :
          "Assign a separate record. This does not link a scheduled task, file or other work."}</p>}
        <label className="block">Name<input ref={input} className={field} required maxLength={160} value={name}
          placeholder={page?.spec.section === "Studio" ? "Add source" : undefined} onChange={e => setName(e.target.value)} /></label>
        {!record && <label className="block">Purpose<textarea className={field} rows={3} required maxLength={1000}
          placeholder="What can someone do with it?" value={purpose} onChange={e => setPurpose(e.target.value)} /></label>}
        {area ? <p>{area} · {editions[record!.spec.app]} · Area and edition stay fixed.</p> :
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label>Primary area<select required className={field} value={primaryArea} onChange={e => setArea(e.target.value)}>
              <option value="">Choose area</option>{areas.map(a => <option key={a}>{a}</option>)}</select></label>
            <label>Edition<select required className={field} value={app} onChange={e => setApp(e.target.value)}>
              <option value="">Choose edition</option>{apps.map(a => <option key={a} value={a} disabled={!available.includes(a)}>{editions[a]}</option>)}</select></label>
          </div>}
        {renamed && <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={retain}
          onChange={e => setRetain(e.target.checked)} />Keep “{record.spec.name}” as a searchable alias</label>}
        {!page && <>
          <details><summary className="cursor-pointer">Add searchable aliases</summary>
            <label className="mt-2 block">New aliases only, one per line<textarea className={field} value={aliases} onChange={e => setAliases(e.target.value)} /></label>
          </details>
          <details><summary className="cursor-pointer">Technical details</summary>
            {record && <p>{record.id} · revision {record.revision}</p>}
            <label className="mt-2 block">Earlier keys, one per line ({process ? "process:old-name" : "area:old-name"})
              <textarea className={field} value={keys} onChange={e => setKeys(e.target.value)} /></label>
          </details>
        </>}
        {invalid && <p role="alert">{invalid}</p>}
        <div className="flex flex-wrap gap-2">
          <FormButton type="submit" size="sm" variant="primary" disabled={failed}>Review details</FormButton>
          <FormButton size="sm" onClick={close}>Cancel</FormButton>
        </div>
      </form>}
    {error && <p role="alert">{error}</p>}
    {showOutcome && <Outcome {...submission} submit={submit} command={command} close={close} edit={edit}
      allowed={command.action === "create-feature-from-page" ? pageCreationIsCurrent(data, command, distinct) : available.includes(command.app)}
      awaitingConfirmation={!attempt && comparison?.kind === "ready" && (!comparison.confirmed || !!error)} />}
    {!attempt && comparison && comparison.kind !== "ready" && <>
      {comparison.kind === "loading" || comparison.kind === "refreshing" ?
        <p role="status">{comparison.kind === "loading" ? "Checking existing features…" : "Refreshing Product…"}</p> :
        <p role="alert">{comparison.kind === "invalid" ? "Check the name, purpose, area and edition before comparing again." :
          comparison.kind === "unavailable" ? "Could not check the existing features. Try the comparison again." :
          comparison.kind === "stale" ? "Refresh Product before comparing again." :
          "Product changed or the page links need review. Check the existing features before comparing again."}</p>}
      <div className="flex flex-wrap gap-2">
        {comparison.kind === "unavailable" && <FormButton size="sm" disabled={failed}
          onClick={() => void comparisonFlow.compare(comparison.command)}>Retry comparison</FormButton>}
        {comparison.kind === "stale" && <FormButton size="sm" onClick={() => void comparisonFlow.refresh()}>Refresh Product</FormButton>}
        <FormButton size="sm" onClick={edit}>Edit details</FormButton>
        <FormButton size="sm" onClick={close}>Close</FormButton>
      </div>
    </>}
  </>;
}

function FeatureChoices({ features, openFeature }: {
  features: ReturnType<typeof pageFeatures>; openFeature?: (id: string) => void;
}) {
  return <section aria-label="Existing features" className="min-w-0 space-y-2">
    <h4 className="font-medium">Existing features</h4>
    <ul className="space-y-2">{features.map(feature => <li key={feature.id} className="space-y-1 rounded-lg bg-form-soft p-3">
      <p className="font-medium">{feature.name}</p>
      <p className="whitespace-pre-wrap">{feature.purpose}</p>
      <p className="text-muted-foreground">{editions[feature.app]}{feature.primaryArea && " · " + feature.primaryArea}</p>
      {openFeature && <FormButton size="sm" className={button} onClick={() => openFeature(feature.id)}>Open {feature.name}</FormButton>}
      <details><summary className="cursor-pointer">Technical details</summary>
        <p>{feature.id} · revision {feature.revision}</p>
      </details>
    </li>)}</ul>
  </section>;
}

function Review({ command, node }: { command: Command; node?: WorkspaceNode }) {
  const { data, map, draft } = useIdentity();
  const id = node?.id;
  const page = command.action === "create-feature-from-page";
  const direct = id ? data.jobs.filter(j => j.spec.nodeIds.includes(id)) : [];
  const related = id ? data.jobs.filter(j => {
    const entry = map.byId.get(map.byJob.get(j.id) ?? "");
    return !direct.includes(j) && (page ? entry?.workPageIds.includes(id) : entry?.nodeId === id);
  }) : [];
  const talks = id && !page ? data.talks?.filter(t => t.plan?.subject?.id === id) ?? [] : [];
  return <div className="space-y-2">
    <p className="font-medium">{command.name} · {command.primaryArea} · {editions[command.app]}</p>
    {"purpose" in command && <p className="whitespace-pre-wrap">{command.purpose}</p>}
    {!page && <p>Existing aliases stay. {command.aliases.length ? "New aliases · " + command.aliases.join(", ") : "No new aliases."}</p>}
    <details><summary className="cursor-pointer">Technical details</summary>
      <p>{command.id} · {page ? command.pageId + " · page revision " + command.pageRevision : "revision " + command.revision}</p>
      {!page && command.priorKeys.length > 0 && <p>Additional keys · {command.priorKeys.join(", ")}</p>}
    </details>
    {id && <p>{page ? "Recent work naming the page" : "Recent work naming this record"} · {direct.map(j => j.spec.title).join(", ") || "None shown"}</p>}
    {related.length > 0 && <p>Possible matches only · {related.map(j => j.spec.title).join(", ")}</p>}
    {areaOf(node) && <>
      {talks.length > 0 && <p>Open Talk selections · {talks.map(t => t.title).join(", ")}</p>}
      {draft?.selection?.id === id && <p>Your saved Talk draft also uses this record.</p>}
      <p>Earlier Talk selections keep their revision. Review the updated subject and start a new discussion before starting work.</p>
    </>}
    <p>{page ? "Only this page gets a new feature link." : "Existing links stay. A matching story name does not link work to this record."} Saving opens the record in Product. It starts no work and confirms no delivery.</p>
  </div>;
}

function Outcome({ command, attempt, checked, busy, submit, hold, sameFilter, close, edit, allowed, awaitingConfirmation }:
  Omit<ReturnType<typeof useIdentitySubmission>, "error" | "clearError"> & {
    command: Command; close: () => void; edit: () => void; allowed: boolean; awaitingConfirmation: boolean;
  }) {
  const { failed } = useIdentity();
  if (busy) return <p role="status">Checking Product…</p>;
  const recheck = attempt && (!checked || failed);
  return <>
    {attempt && <p role="alert">{attempt.outcome === "received" ? "Receipt received. Check Product before continuing." :
      attempt.outcome === "conflict" ? "Conflict. Refresh Product before another review." :
      "The save is uncertain. Check the record and retry only this exact request. Do not create a replacement."}</p>}
    {(hold || !allowed) && <p role="alert">{hold || "The page changed. Review existing features before continuing."}</p>}
    <div className="flex flex-wrap gap-2">
      {recheck ? <FormButton size="sm" disabled={!sameFilter} onClick={() => void submit()}>Check Product</FormButton> :
        <FormButton size="sm" variant="primary" className={button} disabled={failed || !!hold || !allowed || awaitingConfirmation}
          onClick={() => void submit(command)}>{attempt ? "Retry exact request" : command.action === "create-feature-from-page" ?
            "Create feature" : command.action === "assign-process" ? "Confirm process" : "Confirm name"}</FormButton>}
      {!attempt && <FormButton size="sm" onClick={edit}>Edit details</FormButton>}
      <FormButton size="sm" onClick={close}>Close</FormButton>
    </div>
  </>;
}
