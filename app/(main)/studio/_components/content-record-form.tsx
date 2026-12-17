"use client";

import { startTransition, useActionState, useCallback, useEffect, useMemo, useState } from "react";
import { CONTENT_LEVELS, CONTENT_STAGES } from "@/lib/studio/content-policy";
import { saveContentAction } from "../(tenant)/content/actions";
import { initialScriptTemplateSelection, type ScriptTemplateOption } from "@/lib/studio/script-template-policy";
import { ScriptTemplateBeats } from "./script-template-beats";
import Link from "next/link";
import { reconcileBlocks } from "@/lib/studio/script-blocks";
import type { VoiceRow } from "@/lib/studio/voices/policy";
import { ScriptBlockEditor } from "./script-block-editor";
import { savedBrief } from "@/lib/studio/script-brief-edit-policy";
import { FormButton } from "@/components/form/button";

export function ContentRecordForm({ locationId, recordId, version, title = "", payload = {}, templateOptions = [],
  pinnedTemplateId, templateSelectionSaved, canSelectTemplate = false, visible = "all", voices = [], locked = false, scriptLock, scriptRevision, briefOpen, onWriteScript, onScriptSaved, onScriptSaveState, onAskAboutBlock, quoteMedia, clipReference }:  {
  voices?: readonly VoiceRow[]; /** The piece is archived: the script is read-only. */ locked?: boolean;
  /** Which part the workspace shows. Every field stays mounted (hidden ones keep their values and are still submitted), so switching modes never loses an unsaved edit. */
  visible?: "all" | "script" | "details" | "none";
  scriptLock?: boolean;
  briefOpen?: boolean;
  onWriteScript?: (brief: string, origin: HTMLElement) => void;
  scriptRevision?: { version: number; text: string } | null;
  onScriptSaved?: (version: number) => void;
  onScriptSaveState?: (saved: boolean) => void;
  clipReference?: React.ComponentProps<typeof ScriptBlockEditor>["clipReference"];
  quoteMedia?: React.ComponentProps<typeof ScriptBlockEditor>["quoteMedia"];
  onAskAboutBlock?: React.ComponentProps<typeof ScriptBlockEditor>["onAskAboutBlock"];
  locationId: string; recordId: string; version: number; title?: string; payload?: Record<string, unknown>;
  templateOptions?: readonly ScriptTemplateOption[]; pinnedTemplateId?: string | null;
  templateSelectionSaved?: boolean; canSelectTemplate?: boolean;
}) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(
    ["title", "summary", "notes"].map((field) => [field, field === "title" ? title : typeof payload[field] === "string" ? payload[field] as string : ""]),
  ));
  const [stage, setStage] = useState(Object.hasOwn(payload, "stage") ? String(payload.stage ?? "") : "idea");
  const [level, setLevel] = useState(Object.hasOwn(payload, "level") ? String(payload.level ?? "") : "discover");
  const [pillar, setPillar] = useState(payload.pillar == null ? "" : String(payload.pillar));
  const savedStatus = payload.approved ? "approved" : payload.scriptInReview ? "review" : "draft";
  const [status, setStatus] = useState<string>(savedStatus);
  const [review, setReview] = useState<string>(savedStatus);

  const [editorSaved, setEditorSaved] = useState(true);
  const [scriptDirty, setScriptDirty] = useState(false);
  const trackSave = useCallback((saved: boolean, changed: boolean) => {
    setEditorSaved(saved);
    setScriptDirty(changed);
    onScriptSaveState?.(saved);
  }, [onScriptSaveState]);
  const archived = locked || payload.archived === true;
  const [templateId, setTemplateId] = useState(() => canSelectTemplate
    ? initialScriptTemplateSelection({ pinnedId: pinnedTemplateId, selectionSaved: templateSelectionSaved, script: payload.script, options: templateOptions })
    : pinnedTemplateId ?? "unchanged");
  const selectedTemplate = templateOptions.find(template => template.id === templateId);
  // Autosave moves the version forward; the Save button must always use the newest one.
  const [liveVersion, setLiveVersion] = useState(version);
  useEffect(() => {
    if (version < liveVersion) return;
    setReview(savedStatus);
    setStatus(savedStatus);
  }, [version, liveVersion, savedStatus]);
  const editorVersion = Math.max(version, scriptRevision?.version ?? 0);
  const initialBlocks = useMemo(() => reconcileBlocks(scriptRevision && scriptRevision.version >= version
    ? { ...payload, script: scriptRevision.text } : payload), [payload, scriptRevision, version]);
  const adoptVersion = useCallback((saved: number, savedHere = true) => { setLiveVersion(saved); if (savedHere) onScriptSaved?.(saved); }, [onScriptSaved]);
  useEffect(() => {
    if (!scriptRevision) return;
    setLiveVersion(current => Math.max(current, scriptRevision.version));
    setStatus("draft"); setReview("draft");
    if (scriptRevision.text.trim()) setStage(current => current === "idea" ? "script" : current);
    else setStage(current => current === "script" ? "idea" : current);
  }, [scriptRevision]);
  const editorScript = scriptRevision && scriptRevision.version >= version
    ? scriptRevision.text : typeof payload.script === "string" ? payload.script : "";
  const initialVoiceId = typeof payload.voiceId === "string" ? payload.voiceId : "";
  const scriptChanged = useCallback((hasScript: boolean) => {
    setStatus("draft"); setReview("draft");
    setStage(current => hasScript && current === "idea" ? "script" : !hasScript && current === "script" ? "idea" : current);
  }, []);
  const [state, action, pending] = useActionState(saveContentAction.bind(null, locationId, recordId, liveVersion), {});
  const inputClass = "fm-field";
  return (
    // A server action can return a recoverable error. A native reset would
    // silently put the review and pipeline selects back on their first option.
    <form action={action} hidden={visible === "none"} className="fm-panel" style={{ gap: "1rem", padding: "clamp(.75rem, 3vw, 1.5rem)", display: visible === "none" ? "none" : undefined }} onSubmit={event => {
      event.preventDefault();
      if (!editorSaved || pending || scriptLock || visible === "script") return;
      const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
      startTransition(() => action(form));
    }}>
      <div hidden={visible === "script"} className="space-y-5">
      <label className="fm-label">Title<input name="title" value={values.title} required maxLength={180} onChange={(event) => setValues({ ...values, title: event.target.value })} className={inputClass} /></label>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="fm-label">Content stage<select name="stage" value={stage} onChange={(event) => setStage(event.target.value)} className={inputClass}>
          {!CONTENT_STAGES.includes(stage as typeof CONTENT_STAGES[number]) ? <option value={stage}>Unrecognized: {stage}</option> : null}
          {CONTENT_STAGES.map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
        </select></label>
        <label className="fm-label">Audience stage<select name="level" value={level} onChange={(event) => setLevel(event.target.value)} className={inputClass}>
          {!CONTENT_LEVELS.includes(level as typeof CONTENT_LEVELS[number]) ? <option value={level}>Unrecognized: {level}</option> : null}
          {CONTENT_LEVELS.map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
        </select></label>
        <label className="fm-label">Content pillar<select name="pillar" value={pillar} onChange={(event) => setPillar(event.target.value)} className={inputClass}>
          <option value="">Not set</option>{!["", "1", "2", "3", "4"].includes(pillar) ? <option value={pillar}>Unrecognized: {pillar}</option> : null}
          {[1, 2, 3, 4].map((value) => <option key={value} value={value}>Pillar {value}</option>)}
        </select></label>
      </div>
          {selectedTemplate || canSelectTemplate ? <div className="space-y-2">
            {canSelectTemplate && templateOptions.length ? <label className="fm-label">
              Script template
              <select name="scriptTemplateVersion" value={templateId} onChange={event => setTemplateId(event.target.value)} className={inputClass}>
                {templateId === "unchanged" ? <option value="unchanged">Choose a template (optional)</option> : null}
                <option value="">No template</option>
                {templateOptions.map(template => <option key={template.id} value={template.id}>{template.name} · v{template.version}</option>)}
              </select>
            </label> : canSelectTemplate ? <p className="fm-meta">No approved templates yet. <Link className="fm-link" href="/studio/content/templates">Browse script templates</Link></p> : null}
            {selectedTemplate ? <details className="space-y-2">
              <summary style={{ cursor: "pointer", fontWeight: 560 }}>{canSelectTemplate ? "View template beats" : `${selectedTemplate.name} · v${selectedTemplate.version}`}</summary>
              <p className="fm-meta" style={{ overflowWrap: "anywhere" }}>{selectedTemplate.purpose}</p>
              <ScriptTemplateBeats beats={selectedTemplate.beats} />
            </details> : null}
          </div> : null}
      </div>
      <div hidden={visible === "details"} className="space-y-4">
        {visible === "script" ? <p className="fm-meta">
          Script review · {scriptDirty ? "Draft" : review === "approved" ? "Approved" : review === "review" ? "In review" : "Draft"}
          {archived ? " · Archived, read-only" : " · Change in Details"}
        </p> : null}
        <fieldset disabled={scriptLock || pending} className="min-w-0">
        <ScriptBlockEditor key={recordId} appliedVersion={scriptRevision?.version} locationId={locationId} recordId={recordId} version={editorVersion} savedScript={editorScript} initialBlocks={initialBlocks} voices={voices} initialVoiceId={initialVoiceId}
          initialBrief={savedBrief(payload)} briefOpen={briefOpen} onWriteScript={onWriteScript} onScriptChange={scriptChanged}
          archived={archived} quoteMedia={quoteMedia} clipReference={clipReference} onVersion={adoptVersion} onSaveState={trackSave} onAskAboutBlock={onAskAboutBlock} />
        </fieldset>

      </div>
      {[{ name: "summary", label: "Idea summary", rows: 3 }, { name: "notes", label: "Production notes", rows: 6 }].map(({ name, label, rows }) => (
        <div key={name} hidden={visible === "script"} className="space-y-3">
          <label className="fm-label">{label}<textarea name={name} rows={rows} value={values[name]} maxLength={name === "script" ? 100_000 : 20_000} onChange={(event) => setValues({ ...values, [name]: event.target.value })} className={inputClass} /></label>
        </div>
      ))}
      <div hidden={visible === "script"} className="space-y-4">
        <label className="fm-label">Script review status
          <select className={inputClass} name="reviewStatus" value={status} onChange={event => setStatus(event.target.value)} disabled={archived || !editorSaved || scriptLock || pending}>
            <option value="draft">Draft</option><option value="review">In review</option><option value="approved">Approved</option>
          </select>
        </label>
        {state.error ? <p role="alert" className="fm-note">{state.error}</p> : null}
        <div className="fm-decision"><FormButton type="submit" variant="primary" loading={pending} disabled={scriptLock || !editorSaved}>{pending ? "Saving…" : "Save details"}</FormButton></div>
        {!editorSaved ? <p role="status" className="fm-meta">Finish saving your brief and script before saving details.</p> : null}
        <details className="border-t pt-3">
          <summary className="cursor-pointer text-sm font-medium">{archived ? "Restore archived draft" : "Archive options"}</summary>
          {/* Only the explicit submit button includes archivedPresent. Normal detail saves leave archive state alone. */}
          <input type="hidden" name="archived" value={archived ? "" : "on"} />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="fm-meta">{archived ? "Restore this piece to edit its script." : "Archived pieces stay available in Content."} This also saves your details.</span>
            <FormButton type="submit" name="archivedPresent" value="1" disabled={pending || scriptLock || !editorSaved}>
              {archived ? "Restore draft" : "Archive draft"}
            </FormButton>
          </div>
        </details>
      </div>
    </form>
  );
}
