"use client";
import { StudioBreadcrumb } from "@/app/(main)/studio/_components/studio-page-header";
import { KnowledgeChatPanel, type AssistantPanelHandle } from "@/app/(main)/studio/_components/knowledge-chat-panel";
import { PAID_CONNECTION_KINDS } from "@/lib/ai/workflow-capabilities";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Check, Circle, ExternalLink, Loader2, Lock, Minus, Pencil, Send, Sparkles } from "lucide-react";
import { FormButton, FormButtonLink } from "@/components/form/button";
import { Field } from "@/components/form/content";
import type { FieldView, OnboardingView, TopicView } from "@/lib/onboarding/view";
import { displayValue, fieldFormat, fromText, multiline, toText } from "@/lib/onboarding/field-text";
import { BusinessBasics } from "./business-basics";
import { firstActions, ONBOARDING_LATER_COOKIE, type ConnectLink } from "@/lib/onboarding/entry";
import { activeTopic, currentTopic } from "@/lib/onboarding/screen-state";

type Props = { initialView: OnboardingView; locationId: string; connect: ConnectLink[]; homeHref: string; updateMode?: boolean };
type Editing = { topic: string; field: string } | null;

const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };

/**
 * Business onboarding: a timeline of topics that fills in as research and answers arrive, beside a chat that asks one
 * thing at a time and offers what research found to confirm, edit or skip. On phones the chat opens over the timeline. Without an AI connection the chat is locked and explains what to connect.
 */
export function OnboardingScreen({ initialView, locationId, connect, homeHref, updateMode }: Props) {
  const [view, setView] = useState(initialView);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [editing, setEditing] = useState<Editing>(null), [selected, setSelected] = useState<string | null>(null);
  const assistant = useRef<AssistantPanelHandle>(null);
  const mayCharge = view.ai.sources.some(source => source.ready && PAID_CONNECTION_KINDS.includes(source.kind));
  const chatInput = useRef<HTMLTextAreaElement>(null), chatEnd = useRef<HTMLDivElement>(null);
  const locked = view.openMode === "locked" || (!view.ai.available && view.canEdit);
  const current = useMemo(() => currentTopic(view.topics), [view.topics]);
  const active = activeTopic(view.topics, selected) ?? undefined;
  const started = view.researchStarted ?? Boolean(view.input.name || view.input.website);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/onboarding", { cache: "no-store", headers: { "X-Studio-Tenant": locationId } });
      const data = await res.json(); if (res.ok && data.view) setView(data.view);
    } catch { /* the next poll retries */ }
  }, [locationId]);
  // Poll while research runs; stop when it is idle.
  useEffect(() => { if (!view.researching) return; const t = setInterval(() => void load(), 3000); return () => clearInterval(t); }, [view.researching, load]);
  useEffect(() => {
    const log = chatEnd.current?.parentElement;
    if (log && view.messages.length) log.scrollTop = log.scrollHeight;
  }, [view.messages.length]);

  async function command(body: Record<string, unknown>, after?: () => void) {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/onboarding", { method: "POST", headers: { "content-type": "application/json", "X-Studio-Tenant": locationId }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok || (!data.view && data.saved !== true)) throw new Error(data.error || "Try again.");
      if (data.view) setView(data.view);
      if (body.action === "basics" && body.mode === "later") later();
      else after?.();
      return true;
    } catch (e) { setError(e instanceof TypeError ? "Couldn't reach the server. Check your connection and try again." : e instanceof Error ? e.message : String(e)); return false; }
    finally { setBusy(false); }
  }
  const later = () => { document.cookie = `${ONBOARDING_LATER_COOKIE}=${encodeURIComponent(locationId)}; path=/; SameSite=Lax`; window.location.assign(homeHref); };
  if (view.firstAction && !updateMode && view.status === "not_started") {
    return <BusinessBasics view={view} studio={homeHref === "/studio"} busy={busy} error={error} save={command} />;
  }
  const finish = () => command({ action: "finish" }, () => {
    if (view.firstAction && !updateMode) window.location.replace(firstActions[view.firstAction].href);
  });
  const edit = (topic: string, field: string) => { setSelected(topic); setEditing({ topic, field }); };

  const brandWebsite = view.topics.find(topic => topic.id === "online")?.fields.find(field => field.key === "website")?.value;

  async function suggestWritingInstructions() {
    const { generateBrandVoiceFromSite } = await import("@/app/(main)/admin/content/ai-actions");
    const result = await generateBrandVoiceFromSite(locationId, typeof brandWebsite === "string" ? brandWebsite : undefined);
    if (!result.success || !result.voice) throw new Error(result.error || "Could not suggest writing instructions.");
    return result.voice;
  }

  const timeline = <Timeline view={view} suggestWritingInstructions={view.ai.available && view.canEdit && view.ai.sources.some(source => source.scope !== "device") ? suggestWritingInstructions : undefined} active={active} editing={editing} busy={busy} canEdit={view.canEdit}
    onSelect={id => setSelected(id)} onEdit={edit} onCancel={() => setEditing(null)}
    onSave={(topic, field, value) => command(typeof value === "object" && value && "fieldState" in value ? { action: "field-state", topic, field, status: value.fieldState } : { action: "edit", topic, field, value }, () => setEditing(null))}
    onConfirm={(topic, field) => command({ action: "confirm", topic, field })} />;

  const chat = <div className="flex min-h-0 flex-1 flex-col">
    <div className="min-h-24 flex-1 space-y-3 overflow-y-auto p-3" role="log" aria-label="Conversation" aria-live="polite">
      {view.canEdit && view.status !== "done" && !updateMode && <div>
        <FormButton size="sm" disabled={busy} onClick={finish}>{started ? "Finish setup" : "Continue without AI"}</FormButton>
      </div>}
      {view.messages.map(m => <Message key={m.id} role={m.role} text={m.text} />)}
      {locked ? <ConnectCard links={connect} canEdit={view.canEdit} />
        : !view.canEdit ? <p className="fm-panel fm-body" style={{ background: "var(--form-surface)" }}>Only an admin of this {view.app === "substo" ? "brand" : "location"}, signed in as themselves, can fill in the business profile.</p>
        : !started ? <StartCard busy={busy} defaultName={view.firstAction && !updateMode ? undefined : String(view.topics.find(t => t.id === "business")?.fields.find(f => f.key === "name")?.value ?? "")} onStart={(values) => command({ action: "start", ...values }, () => chatInput.current?.focus())} />
        : current ? <TopicPrompt topic={current} busy={busy}
            onConfirmAll={() => command({ action: "confirm-topic", topic: current.id }, () => chatInput.current?.focus())}
            onEdit={field => assistant.current?.reveal(() => edit(current.id, field))} onSkip={() => command({ action: "skip", topic: current.id }, () => chatInput.current?.focus())} />
        : <Summary view={view} busy={busy} onFinish={finish} onResearch={() => command({ action: "start" })} />}
      {started && !locked && <ResearchProgress topics={view.topics} researching={view.researching} note={view.researchNote} />}
      <div ref={chatEnd} />
    </div>
    {error && <p role="alert" className="fm-note px-3">{error}</p>}
    {view.canEdit && !locked && mayCharge && <p className="px-3 text-xs text-form-notice">Research and answers can use a paid API.</p>}
    <form className="flex shrink-0 items-end gap-2 border-t p-3" onSubmit={async e => {
      e.preventDefault(); const text = chatInput.current?.value.trim(); if (!text) return;
      if (await command({ action: "say", text, ...(current ? { topic: current.id } : {}) }) && chatInput.current) {
        chatInput.current.value = "";
        if (chatInput.current.getClientRects().length) chatInput.current.focus();
      }
    }}>
      <label htmlFor="onboarding-answer" className="sr-only">Your answer</label>
      <textarea data-assistant-field id="onboarding-answer" ref={chatInput} rows={2} maxLength={2000} disabled={locked || !view.canEdit || !started || busy}
        placeholder={locked ? "Connect an AI to start" : !started ? "Fill in the form above to start" : "Answer in your own words…"}
        className="fm-field min-w-0 flex-1 resize-y" style={{ background: "var(--form-surface)" }}
        onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing && !e.repeat && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
      <FormButton type="submit" variant="primary" size="icon" loading={busy} disabled={locked || !view.canEdit || !started} aria-label="Send answer" icon={<Send aria-hidden="true" />} />
    </form>
  </div>;

  return <main className="fm-page" style={{ width: "min(94%, 84rem)", display: "flex", flexDirection: "column", gap: "0.75rem", paddingBlock: homeHref === "/studio" ? "0 1.25rem" : "1.25rem" }}>
    {homeHref === "/studio" && <StudioBreadcrumb items={[{ label: "Business profile" }]} />}
    <KnowledgeChatPanel control={assistant} contextKey={`${view.app}:${locationId}:onboarding`}
      description="Business profile" initiallyOpen={!updateMode && initialView.openMode !== "none"} openOnDesktop chat={chat}
      toolbar={<header className="fm-page-head min-w-0 flex-auto">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="fm-title fm-title--compact">Business profile</h1>
          <span className="fm-tag">{view.status === "done" ? "Complete" : !started ? "Not started" : `${view.completeness.confirmed} of ${view.completeness.total} topics done`}</span>
          {view.researching && <span className="fm-meta inline-flex items-center gap-1" role="status"><Loader2 className="h-3 w-3 animate-spin" aria-hidden />Researching</span>}
        </div>
        <div className="flex flex-wrap gap-2">
          {view.canEdit && view.status !== "done" && (!view.firstAction || view.status !== "not_started") && <FormButton size="sm" disabled={busy} onClick={finish}>
            {started || updateMode ? "Finish setup" : "Continue without AI"}
          </FormButton>}
          {view.firstAction && updateMode && view.status === "not_started" && <FormButtonLink size="sm" href={view.app === "estio" ? "/admin/onboarding" : "/studio/onboarding"}>Resume business setup</FormButtonLink>}
          {view.status !== "done" && !updateMode && <FormButton variant="ghost" size="sm" onClick={later}>Later</FormButton>}
          {homeHref !== "/studio" && (view.status === "done" || updateMode) && <FormButtonLink variant="ghost" size="sm" href={homeHref}>Back</FormButtonLink>}
        </div>
      </header>}>
      {error && <p role="alert" className="fm-panel fm-panel--danger fm-body">{error}</p>}
      {timeline}
    </KnowledgeChatPanel>
  </main>;
}

function Message({ role, text }: { role: string; text: string }) {
  if (role === "system") return <p className="fm-meta text-center">{text}</p>;
  return <div className="fm-body max-w-[85%] whitespace-pre-wrap break-words rounded-[var(--form-radius-field)] px-3 py-2" style={role === "owner" ? { marginLeft: "auto", background: "var(--form-accent)", color: "var(--form-on-accent)" } : { background: "var(--form-surface)" }}>{text}</div>;
}

function ConnectCard({ links, canEdit }: { links: ConnectLink[]; canEdit: boolean }) {
  return <div className="fm-panel" style={{ background: "var(--form-surface)" }}>
    <p className="fm-h4 flex items-center gap-2"><Lock className="h-4 w-4" aria-hidden />Connect an AI to start research</p>
    <p className="fm-meta">I research your business with your own AI account, so it runs on your plan or key. Connect any one of these{canEdit ? "" : " (an admin needs to do this)"}, then come back:</p>
    <ul className="space-y-2">{links.map(l => <li key={l.href}><Link href={l.href} className="fm-item flex items-start gap-2" style={{ background: "var(--form-soft)" }}>
      <ExternalLink className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span><span className="fm-body block"><b>{l.label}</b></span><span className="fm-meta block">{l.description}</span></span></Link></li>)}</ul>
  </div>;
}

function StartCard({ busy, defaultName, onStart }: { busy: boolean; defaultName?: string; onStart: (values: Record<string, string>) => void }) {
  return <form className="fm-panel" style={{ gap: "0.9rem", background: "var(--form-surface)" }} onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget); onStart(Object.fromEntries(Array.from(f.entries()).map(([k, v]) => [k, String(v).trim()]))); }}>
    <p className="fm-body">Tell me what you are building. Research follows your stage and setup. You confirm every suggestion.</p>
    <div className="grid min-w-0 gap-3">
      <Field label="Stage"><select data-assistant-field name="stage" required className="fm-field"><option value="">Choose stage</option><option value="starting">Starting from scratch</option><option value="operating">Already operating</option></select></Field>
      <Field label="Identity"><select name="kind" required className="fm-field"><option value="">Choose identity</option><option value="business">Business</option><option value="personal_brand">Personal brand</option></select></Field>
      <Field label="Presence"><select name="presence" required className="fm-field"><option value="">Choose presence</option><option value="online">Online</option><option value="physical">Physical</option><option value="both">Both</option></select></Field>
    </div>
    <Field label="Describe your business or personal brand"><textarea name="summary" required maxLength={2000} rows={3} className="fm-field" /></Field>
    <div className="grid min-w-0 gap-3">
      {defaultName !== undefined && <Field label="Business name"><input name="name" defaultValue={defaultName} maxLength={200} autoComplete="organization" className="fm-field" /></Field>}
      <Field label="Website"><input name="website" maxLength={2048} inputMode="url" placeholder="example.com" autoComplete="url" className="fm-field" /></Field>
    </div>
    <div><FormButton type="submit" variant="primary" loading={busy} icon={<Sparkles aria-hidden="true" />}>Start research</FormButton></div>
  </form>;
}

function Sources({ urls }: { urls: string[] }) {
  if (!urls.length) return null;
  return <span className="fm-meta"> · from {urls.slice(0, 2).map((u, i) => <a key={u} href={u} target="_blank" rel="noreferrer" className="fm-link">{i ? ", " : ""}{host(u)}</a>)}</span>;
}

function TopicPrompt({ topic, busy, onConfirmAll, onEdit, onSkip }: { topic: TopicView; busy: boolean; onConfirmAll: () => void; onEdit: (field: string) => void; onSkip: () => void }) {
  const suggested = topic.fields.filter(f => f.status === "suggested");
  return <div className="fm-panel" style={{ background: "var(--form-surface)" }}>
    <p className="fm-eyebrow">{topic.title}</p>
    {suggested.length ? <>
      <p className="fm-body">Is this right?</p>
      <ul className="space-y-1.5">{suggested.map(f => <li key={f.key} className="fm-body"><b>{f.label}:</b> {f.suggestion?.value ?? displayValue(f.kind, f.value)}<Sources urls={f.suggestion?.sources ?? f.sources} /></li>)}</ul>
      <div className="flex flex-wrap gap-2">
        <FormButton size="sm" variant="primary" disabled={busy} onClick={onConfirmAll} icon={<Check aria-hidden="true" />}>{suggested.length > 1 ? "Confirm all" : "Confirm"}</FormButton>
        <FormButton size="sm" disabled={busy} onClick={() => onEdit(suggested[0].key)} icon={<Pencil aria-hidden="true" />}>Edit</FormButton>
        <FormButton size="sm" variant="ghost" disabled={busy} onClick={onSkip}>Skip</FormButton>
      </div>
    </> : <>
      <p className="fm-body">{topic.researching ? `I'm still looking this up. Meanwhile: ${topic.question}` : topic.question}</p>
      <div className="flex flex-wrap gap-2"><FormButton size="sm" disabled={busy} onClick={() => onEdit(topic.fields[0].key)} icon={<Pencil aria-hidden="true" />}>Fill in directly</FormButton>
        <FormButton size="sm" variant="ghost" disabled={busy} onClick={onSkip}>Skip</FormButton></div>
    </>}
  </div>;
}

function ResearchProgress({ topics, researching, note }: { topics: TopicView[]; researching: boolean; note?: string | null }) {
  const running = topics.filter(t => t.researching), failed = topics.filter(t => t.researchError);
  if (!researching && !failed.length) return null;
  return <div className="fm-meta space-y-1" role="status">
    {researching && <p className="flex items-center gap-1.5"><Loader2 className="h-3 w-3 animate-spin" aria-hidden />Researching {running.length ? running.map(t => t.title.toLowerCase()).join(", ") : "your website"}…</p>}
    {researching && note && <p>{note}</p>}
    {failed.map(t => <p key={t.id}>Couldn&apos;t research {t.title.toLowerCase()}: {t.researchError}. You can fill it in yourself.</p>)}
  </div>;
}

function Summary({ view, busy, onFinish, onResearch }: { view: OnboardingView; busy: boolean; onFinish: () => void; onResearch: () => void }) {
  const done = view.topics.filter(t => t.status === "confirmed"), missing = view.topics.filter(t => t.status !== "confirmed");
  return <div className="fm-panel" style={{ background: "var(--form-surface)" }}>
    <p className="fm-h4">{view.status === "done" ? "Your business profile is saved." : "Here's everything I'll save."}</p>
    <dl className="fm-body space-y-2">{done.map(t => <div key={t.id}><dt><b>{t.title}</b></dt>
      <dd className="fm-meta">{t.fields.filter(f => f.value !== null && toText(f.kind, f.value)).map(f => `${f.label}: ${displayValue(f.kind, f.value, 80)}`).join(" · ") || "Nothing to add"}</dd></div>)}</dl>
    {missing.length > 0 && <p className="fm-body"><b>Still missing:</b> {missing.map(t => t.title).join(", ")}. You can add these any time.</p>}
    <div className="flex flex-wrap gap-2">
      {view.status === "done" && view.firstAction && <FormButtonLink variant="primary" href={firstActions[view.firstAction].href}>{firstActions[view.firstAction].label}</FormButtonLink>}
      {view.status !== "done" && <FormButton variant="primary" disabled={busy} onClick={onFinish} icon={<Check aria-hidden="true" />}>Finish</FormButton>}
      <FormButton disabled={busy} onClick={onResearch} icon={<Sparkles aria-hidden="true" />}>Research again</FormButton>
    </div>
  </div>;
}

function StatusIcon({ topic }: { topic: TopicView }) {
  const cls = "h-4 w-4";
  if (topic.researching) return <Loader2 className={`${cls} animate-spin text-muted-foreground`} aria-label="Researching" />;
  if (topic.status === "confirmed") return <Check className={`${cls} text-[var(--form-added-text)]`} aria-label="Confirmed" />;
  if (topic.status === "suggested") return <Sparkles className={`${cls} text-[var(--form-notice)]`} aria-label="Suggestions to confirm" />;
  if (topic.status === "skipped") return <Minus className={`${cls} text-muted-foreground`} aria-label="Skipped" />;
  return <Circle className={`${cls} text-muted-foreground`} aria-label="Not started" />;
}

function Timeline({ view, active, editing, busy, canEdit, onSelect, onEdit, onCancel, onSave, onConfirm, suggestWritingInstructions }: {
  view: OnboardingView; active: string | undefined; editing: Editing; busy: boolean; canEdit: boolean;
  onSelect: (id: string) => void; onEdit: (topic: string, field: string) => void; onCancel: () => void;
  onSave: (topic: string, field: string, value: unknown) => void; onConfirm: (topic: string, field: string) => void;
  suggestWritingInstructions?: () => Promise<string>;
}) {
  return <ol aria-label="Profile topics" className="relative space-y-1 rounded-[var(--form-radius-block)] bg-[var(--form-soft)] p-3">
    {view.topics.map((t, i) => {
      const open = t.id === active || t.fields.some(f => f.status !== "empty");
      return <li key={t.id} className="relative pl-7">
        {i < view.topics.length - 1 && <span aria-hidden className="absolute left-[0.6rem] top-6 h-[calc(100%-0.75rem)] w-px bg-[var(--form-line)]" />}
        <span className="absolute left-0 top-1.5"><StatusIcon topic={t} /></span>
        <button type="button" onClick={() => onSelect(t.id)} aria-current={t.id === active ? "step" : undefined}
          className={`fm-body w-full rounded-[var(--form-radius-chip)] px-2 py-1 text-left font-medium hover:bg-[var(--form-soft-hover)] ${t.id === active ? "bg-[var(--form-soft-hover)]" : ""}`}>{t.title}
          <span className="fm-meta ml-2 font-normal">{t.researching ? "researching" : t.status === "suggested" ? "to confirm" : t.status === "confirmed" ? "done" : t.status === "skipped" ? "skipped" : ""}</span></button>
        {open && <dl className="mb-2 mt-1 space-y-1.5 pl-2">{t.fields.map(f => <FieldRow key={f.key} topic={t.id} field={f} busy={busy} canEdit={canEdit}
          editing={editing?.topic === t.id && editing.field === f.key}
          onSuggest={t.id === "voice" && f.key === "instructions" ? suggestWritingInstructions : undefined} onEdit={() => onEdit(t.id, f.key)} onCancel={onCancel}
          onSave={value => onSave(t.id, f.key, value)} onConfirm={() => onConfirm(t.id, f.key)} />)}</dl>}
      </li>;
    })}
  </ol>;
}

function FieldRow({ topic, field, busy, canEdit, editing, onEdit, onCancel, onSave, onConfirm, onSuggest }: { topic: string; field: FieldView; busy: boolean; canEdit: boolean;
  editing: boolean; onEdit: () => void; onCancel: () => void; onSave: (value: unknown) => void; onConfirm: () => void; onSuggest?: () => Promise<string> }) {
  const id = `field-${topic}-${field.key}`;
  const shown = field.suggestion?.value ?? displayValue(field.kind, field.value);
  if (editing) return <EditField id={id} field={field} busy={busy} onCancel={onCancel} onSave={onSave} onSuggest={onSuggest} />;
  return <div className="fm-body">
    <dt className="fm-meta">{field.label}</dt>
    <dd className="flex flex-wrap items-baseline gap-x-2">
      <span className={field.status === "empty" ? "fm-meta" : ""}>{field.status === "not_applicable" ? "Not applicable" : field.status === "not_yet" ? "Not yet" : shown || "Unanswered"}</span>
      {field.status === "suggested" && <span className="fm-meta" style={{ color: "var(--form-notice)" }}>suggested<Sources urls={field.suggestion?.sources ?? field.sources} /></span>}
      {field.status === "confirmed" && field.sources.length > 0 && <Sources urls={field.sources} />}
      {canEdit && field.status === "suggested" && <button type="button" disabled={busy} onClick={onConfirm} className="fm-link text-xs">Confirm</button>}
      {canEdit && <button type="button" id={`${id}-edit`} disabled={busy} onClick={onEdit} className="fm-meta underline" aria-label={`Edit ${field.label}`}>Edit</button>}
    </dd>
  </div>;
}

function EditField({ id, field, busy, onCancel, onSave, onSuggest }: {
  id: string; field: FieldView; busy: boolean; onCancel: () => void; onSave: (value: unknown) => void; onSuggest?: () => Promise<string>;
}) {
  const [text, setText] = useState(() => field.suggestion?.value ?? toText(field.kind, field.value));
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestionError, setSuggestionError] = useState("");

  async function suggest() {
    if (!onSuggest) return;
    setSuggesting(true);
    setSuggestionError("");
    try {
      setText(await onSuggest());
      ref.current?.focus();
    } catch (error) {
      setSuggestionError(error instanceof Error ? error.message : "Could not suggest writing instructions.");
    } finally {
      setSuggesting(false);
    }
  }
  useEffect(() => { ref.current?.focus(); }, []);
  const cancel = () => { onCancel(); requestAnimationFrame(() => document.getElementById(`${id}-edit`)?.focus()); };
  const hint = fieldFormat[field.kind] ?? field.hint;
  return <form className="fm-item" style={{ background: "var(--form-surface)", gap: "0.5rem" }} onSubmit={e => { e.preventDefault(); if (!suggesting) onSave(fromText(field.kind, text)); }}
    onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); cancel(); } }}>
    <label htmlFor={id} className="fm-label"><span>{field.label}</span></label>
    {field.choices ? <select id={id} autoFocus value={text} onChange={e => setText(e.target.value)} className="fm-field"><option value="">Choose</option>{field.choices.map(c => <option key={c} value={c}>{c === "starting" ? "Starting from scratch" : c === "operating" ? "Already operating" : c.replaceAll("_", " ")}</option>)}</select> : multiline(field.kind) ? <textarea className="fm-field" id={id} ref={ref} rows={Math.min(8, Math.max(3, text.split("\n").length + 1))} value={text} readOnly={suggesting} onChange={e => setText(e.target.value)} />
      : <input className="fm-field" id={id} ref={ref} value={text} onChange={e => setText(e.target.value)} type={field.kind === "email" ? "email" : "text"} inputMode={field.kind === "url" ? "url" : undefined} />}
    {hint && <p className="fm-meta">{hint}</p>}
    {suggestionError && <p role="alert" className="fm-note">{suggestionError}</p>}
    <div className="fm-decision"><FormButton type="submit" size="sm" variant="primary" disabled={busy || suggesting}>Save</FormButton>
      {onSuggest && <FormButton size="sm" loading={suggesting} disabled={busy} onClick={suggest}>
        {suggesting ? "Preparing suggestion…" : "Suggest with AI"}
      </FormButton>}
      {field.excludable && <>{([['not_applicable', 'Not applicable'], ['not_yet', 'Not yet'], ['empty', 'Leave unanswered']] as const).map(([status, label]) => <FormButton key={status} size="sm" disabled={busy} onClick={() => onSave({ fieldState: status })}>{label}</FormButton>)}</>}<FormButton size="sm" variant="ghost" onClick={cancel}>Cancel</FormButton></div>
  </form>;
}
