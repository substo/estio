"use client";
import { useRouter } from "next/navigation";
import { useActionState, useState, useTransition } from "react";
import { FormButton } from "@/components/form/button";
import { Field } from "@/components/form/content";
import { FormDialog } from "@/components/form/overlays";
import { StateTag } from "../../_components/settings-ui";
import { CAPABILITIES, CAPABILITY_LABELS, type Capability, type ConnectionPlatform, type ConnectionPrefs } from "@/lib/studio/ai/connections";
import { checkConnectionAction, removeConnectionKeyAction, saveConnectionKeyAction, setConnectionPrefsAction } from "../../ai/actions";

type State = { error?: string; notice?: string };

/** One platform, always laid out the same way. Connected: a masked key with a check, Check and Remove, what it is used for, which models are allowed. Not connected: only the key box. */
export function ConnectionCard({ locationId, platform, hint, prefs, canManage }: { locationId: string; platform: ConnectionPlatform; hint: string | null; prefs: ConnectionPrefs; canManage: boolean }) {
  const router = useRouter();
  const [connected, setConnected] = useState(Boolean(hint));
  const [purposes, setPurposes] = useState<Capability[]>(prefs.purposes ?? platform.supports);
  const [disabled, setDisabled] = useState<string[]>(prefs.disabledModels ?? []);
  const [message, setMessage] = useState<State>({});
  const [confirming, setConfirming] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [busy, start] = useTransition();
  const [save, saveAction, saving] = useActionState(async (_prev: State, form: FormData) => {
    const r = await saveConnectionKeyAction(locationId, platform.id, {}, form);
    if (!r.error) { setConnected(true); setReplacing(false); router.refresh(); }
    return r;
  }, {} as State);

  const persist = (nextPurposes: Capability[], nextDisabled: string[], previous: { purposes: Capability[]; disabled: string[] }) =>
    start(async () => { const r = await setConnectionPrefsAction(locationId, platform.id, nextPurposes, nextDisabled); if (r.error) { setPurposes(previous.purposes); setDisabled(previous.disabled); setMessage(r); } });
  const togglePurpose = (c: Capability) => {
    const previous = { purposes, disabled }, next = purposes.includes(c) ? purposes.filter(x => x !== c) : [...purposes, c];
    setPurposes(next); setMessage({}); persist(next, disabled, previous);
  };
  const toggleModel = (modelId: string) => {
    const previous = { purposes, disabled }, next = disabled.includes(modelId) ? disabled.filter(x => x !== modelId) : [...disabled, modelId];
    setDisabled(next); setMessage({}); persist(purposes, next, previous);
  };
  const remove = () => start(async () => {
    const r = await removeConnectionKeyAction(locationId, platform.id);
    if (r.error) { setMessage(r); setConfirming(false); } else { setConnected(false); setConfirming(false); setMessage({}); router.refresh(); }
  });
  const check = () => start(async () => setMessage(await checkConnectionAction(locationId, platform.id)));

  // Text routing follows the fallback order independently of media model permissions.
  const media = CAPABILITIES.filter(c => c !== "text" && platform.supports.includes(c));
  const models = platform.models.filter(m => m.capability !== "text");
  const keyForm = <form action={saveAction} className="fm-set-row" style={{ alignItems: "end" }}>
    <div className="fm-set-text"><Field label={connected ? "New API key" : "API key"}>
      <input className="fm-field" name="apiKey" type="password" autoComplete="off" spellCheck={false} required /></Field>
      <a href={platform.keyUrl} target="_blank" rel="noreferrer" className="fm-link fm-meta">Where to get a key (opens in a new tab)</a></div>
    <div className="fm-set-control">
      <FormButton type="submit" loading={saving}>{saving ? "Checking…" : connected ? "Replace key" : "Save key"}</FormButton>
      {connected ? <FormButton variant="ghost" onClick={() => setReplacing(false)}>Cancel</FormButton> : null}</div>
  </form>;
  return <section id={platform.id} className="fm-set-card">
    <div className="fm-set-head-row">
      <div className="fm-set-head"><h2 className="fm-set-title">API key</h2><p className="fm-meta">{platform.billing}</p></div>
      <StateTag on={connected} onLabel="Key saved" offLabel="No key" />
    </div>
    {connected ? <>
      <div className="fm-set-row">
        <div className="fm-set-text"><p className="fm-meta">The saved key is never shown again.</p></div>
        {canManage ? <div className="fm-set-control">
          <FormButton variant="secondary" size="sm" disabled={busy} onClick={check}>Check connection</FormButton>
          <FormButton variant="secondary" size="sm" disabled={busy} onClick={() => setReplacing(true)}>Replace</FormButton>
          <FormButton variant="ghost" size="sm" disabled={busy} onClick={() => setConfirming(true)}>Disconnect</FormButton>
        </div> : null}
      </div>
      {replacing && canManage ? keyForm : null}
      {platform.supports.includes("text") && <p className="fm-meta">Choose text models and fallback order in <a className="fm-link" href="/settings/ai">AI settings</a>.</p>}
      <div className="space-y-1"><p className="fm-h4">Allow media generation</p>
        <div className="fm-tabs">{media.map(c => { const on = purposes.includes(c);
          return <button key={c} type="button" aria-pressed={on} disabled={!canManage} onClick={() => togglePurpose(c)} className="fm-tab" style={on ? { background: "var(--form-ink)", color: "var(--form-canvas)" } : undefined}>{CAPABILITY_LABELS[c]}</button>; })}</div></div>
      <details className="fm-details"><summary className="fm-meta">Allowed models ({models.filter(m => purposes.includes(m.capability) && !disabled.includes(m.id)).length} of {models.length})</summary>
        <ul className="mt-2 space-y-1">{media.map(c => { const list = models.filter(m => m.capability === c); if (!list.length) return null;
          return <li key={c}><p className="fm-meta">{CAPABILITY_LABELS[c]}{purposes.includes(c) ? "" : " (switched off above)"}</p>
            <ul>{list.map(m => <li key={m.id}><label className="flex min-h-9 items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={!disabled.includes(m.id)} disabled={!canManage} onChange={() => toggleModel(m.id)} />
              <span>{m.label}{m.note ? <span className="block fm-meta">{m.note}</span> : null}</span></label></li>)}</ul></li>; })}</ul></details>
      <FormDialog open={confirming} onOpenChange={o => { if (!busy) setConfirming(o); }} title={`Disconnect ${platform.label}?`}
        description={`The saved key is deleted. Anything that uses ${platform.label} moves to the next item in your AI order, or stops if nothing else can run it.`}
        actions={<><FormButton variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>Keep it</FormButton><FormButton variant="danger" loading={busy} onClick={remove}>Disconnect</FormButton></>}>{null}</FormDialog>
    </> : canManage ? keyForm : <p className="fm-meta">Only an owner or admin can add keys.</p>}
    {save.error ? <p role="alert" className="fm-set-status fm-set-status--error">{save.error}</p> : null}
    {message.error ? <p role="alert" className="fm-set-status fm-set-status--error">{message.error}</p> : message.notice ? <p role="status" className="fm-set-status">{message.notice}</p> : null}
  </section>;
}
