"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bot, ChevronDown, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MAX_TRIAGE_RULES, type TriagePreferences, type TriageRule } from "@/lib/studio/knowledge-triage-policy";
import { useStudioCommand } from "../../_components/use-studio-command";
import { autoTriageAction, describePreferencesAction, savePreferencesAction, triageStatusAction, type TriagePreferenceResult } from "./triage-actions";
import { FormButton } from "@/components/form/button";

/** Polls until the paired Mac has finished sorting (about three minutes at most). */
async function waitForMac(locationId: string, outlineId: string | null) {
  for (let attempt = 0; attempt < 45; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 4000));
    if (!(await triageStatusAction(locationId, outlineId)).pending) return true;
  }
  return false;
}

/**
 * A nudge, not the engine. The schedule sweep sorts every undecided takeaway and proposed update in the background (paired Mac or
 * hosted Location ChatGPT only, never a paid API key). Opening a review asks for one batch right now so the first results appear
 * immediately, then says the rest continues in the background. Nothing is approved.
 */
export function AutoTriage({ locationId, outlineId, subjectId = null }: { locationId: string; outlineId: string | null; subjectId?: string | null }) {
  const router = useRouter();
  const started = useRef(false);
  const [working, setWorking] = useState(false);
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const result = await autoTriageAction(locationId, outlineId, subjectId);
      if ("error" in result || result.skipped) return;
      const remaining = result.remaining;
      if (result.queued) {
        setWorking(true);
        await waitForMac(locationId, outlineId);
        setWorking(false);
      }
      if (result.queued || result.saved) router.refresh();
      setMore(remaining > result.saved || Boolean(result.queued));
    })();
  }, [locationId, outlineId, subjectId, router]);
  if (working) return <p role="status" className="text-sm text-muted-foreground">Your Mac is sorting these by your review preferences. Nothing is approved for you.</p>;
  return more ? <p role="status" className="text-sm text-muted-foreground">The agent keeps sorting the rest in the background. Nothing is approved for you.</p> : null;
}

export interface PreferenceScope { id: string | null; label: string; prefs: TriagePreferences }
const endpoint = "/studio/knowledge/extractions/api";

/**
 * What the owner finds relevant, saved per subject or for the whole Location. The agent turns a plain description into
 * separate rules, and can sort a review by them. Rules stay editable here. Agent decisions only recommend.
 */
export function ReviewPreferences({ locationId, scopes, outlineId, defaultOpen = false, saveDirectRules }: {
  locationId: string; scopes: PreferenceScope[]; outlineId?: string; defaultOpen?: boolean;
  saveDirectRules?: (requestId: string, rules: TriageRule[]) => Promise<TriagePreferenceResult>;
}) {
  const router = useRouter();
  const id = useId();
  const [scopeId, setScopeId] = useState<string | null>(scopes[0]?.id ?? null);
  const [rulesByScope, setRules] = useState(() => Object.fromEntries(scopes.map(scope => [String(scope.id), scope.prefs.rules])) as Record<string, TriageRule[]>);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const directInput = useRef<HTMLInputElement>(null);
  const run = useStudioCommand(endpoint);
  const scope = scopes.find(item => item.id === scopeId) ?? scopes[0];
  const rules = rulesByScope[String(scope?.id ?? null)] ?? [];
  if (!scope) return null;
  const total = scopes.reduce((sum, item) => sum + (rulesByScope[String(item.id)]?.length ?? 0), 0);

  async function save(next: TriageRule[], note: string, afterSave?: () => void) {
    setBusy(true); setMessage(null);
    try {
      const requestId = crypto.randomUUID();
      const result = saveDirectRules
        ? await saveDirectRules(requestId, next)
        : await savePreferencesAction(locationId, scope.id, requestId, next);
      if (!result.ok) { setMessage({ text: result.error, error: true }); return; }
      setRules(current => ({ ...current, [String(scope.id)]: result.rules }));
      setMessage({ text: note, error: false });
      afterSave?.();
      router.refresh();
    } catch {
      setMessage({ text: "The preferences could not be saved. Try again.", error: true });
    } finally {
      setBusy(false);
    }
  }
  async function describe() {
    if (!text.trim()) return;
    setBusy(true); setMessage(null);
    const result = await describePreferencesAction(locationId, scope.id, crypto.randomUUID(), rules, text);
    setBusy(false);
    if (!result.ok) { setMessage({ text: result.error, error: true }); return; }
    setRules(current => ({ ...current, [String(scope.id)]: result.rules }));
    setText("");
    setMessage({ text: "Saved. Edit or remove any preference below.", error: false });
    router.refresh();
  }
  async function sort() {
    setMessage(null);
    const result = await run.run({ action: "agentTriage", requestId: crypto.randomUUID(), outlineId, subjectId: scope.id });
    if (result?.ok) {
      const data = result.data as { saved: number; remaining: number; queued?: boolean };
      if (data.queued) {
        setMessage({ text: "Your Mac is sorting these. Recommendations appear here when it finishes.", error: false });
        setBusy(true);
        await waitForMac(locationId, outlineId ?? null);
        setBusy(false);
        setMessage({ text: "Sorted. Use the filters to review the agent's recommendations.", error: false });
        router.refresh();
        return;
      }
      setMessage({ text: data.saved ? `The agent sorted ${data.saved} takeaways. Use the filters to review them.${data.remaining ? ` ${data.remaining} more can be sorted.` : ""}` : "Nothing new to sort.", error: false });
      router.refresh();
    }
  }

  return <details open={defaultOpen} className="fm-details group rounded-lg border px-3 open:pb-3">
    <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
      <Bot aria-hidden className="size-4" />Review preferences{total ? ` (${total})` : ""}
      <ChevronDown aria-hidden className="ml-auto size-4 shrink-0 group-open:rotate-180" />
    </summary>
    <div className="space-y-3">
      {!saveDirectRules && <p className="text-sm text-muted-foreground">Save standing rules for what the agent should recommend keeping or skipping in takeaways and proposed updates. You still approve each change.</p>}
      {scopes.length > 1 ? <label className="grid gap-1 text-sm font-medium" htmlFor={`${id}-scope`}>Applies to
        <select id={`${id}-scope`} className="min-h-11 rounded-md border bg-background px-2 text-sm font-normal" value={String(scope.id)} onChange={event => setScopeId(event.target.value === "null" ? null : event.target.value)}>
          {scopes.map(item => <option key={String(item.id)} value={String(item.id)}>{item.label}</option>)}
        </select></label> : <p className="text-sm font-medium">{scope.label}</p>}
      {rules.length ? <ul className="space-y-1" aria-label="Saved preferences">{rules.map(rule => <li key={rule.id} className="flex items-start gap-2">
        <span className="min-w-0 flex-1 break-words py-2 text-sm">{rule.text}</span>
        <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 sm:size-9" disabled={busy} aria-label={`Remove preference: ${rule.text}`} title="Remove"
          onClick={() => void save(rules.filter(item => item.id !== rule.id), "Preference removed.", saveDirectRules ? () => directInput.current?.focus() : undefined)}>
          <Trash2 aria-hidden className="size-4" />
        </Button>
      </li>)}</ul> : <p className="text-sm text-muted-foreground">No preferences yet for this scope.</p>}
      {saveDirectRules ? <form className="space-y-2" onSubmit={event => {
        event.preventDefault();
        if (busy || !text.trim() || rules.length >= MAX_TRIAGE_RULES) return;
        void save([...rules, { id: crypto.randomUUID(), text: text.trim() }], "Preference saved.", () => {
          setText("");
          directInput.current?.focus();
        });
      }}>
        <label className="fm-label" htmlFor={`${id}-text`}>New preference
          <input ref={directInput} id={`${id}-text`} className="fm-field min-w-0" maxLength={300} value={text} readOnly={busy}
            onChange={event => setText(event.target.value)} />
        </label>
        {rules.length >= MAX_TRIAGE_RULES && <p className="fm-meta">Remove a preference before adding another.</p>}
        <FormButton type="submit" disabled={busy || !text.trim() || rules.length >= MAX_TRIAGE_RULES}>{busy ? "Saving…" : "Add preference"}</FormButton>
      </form> : <>
        <label className="grid gap-1 text-sm font-medium" htmlFor={`${id}-text`}>Describe what is relevant
          <textarea id={`${id}-text`} rows={2} maxLength={1500} value={text} onChange={event => setText(event.target.value)} disabled={busy}
            placeholder="Keep concrete tactics and numbers about offers; skip founder backstory and generic motivation."
            className="rounded-md border bg-background p-2 text-sm font-normal" />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="min-h-11" disabled={busy || !text.trim()} onClick={() => void describe()}>{busy ? "Saving…" : "Save as preferences"}</Button>
          {outlineId ? <Button type="button" variant="outline" className="min-h-11" disabled={busy || run.pending || !total} onClick={() => void sort()}>
            {run.pending ? "Sorting…" : "Sort takeaways with the agent"}</Button> : null}
        </div>
      </>}
      {message ? <p role={message.error ? "alert" : "status"} className={`text-sm ${message.error ? "text-destructive" : "text-muted-foreground"}`}>{message.text}</p> : null}
      {run.error ? <p role="alert" className="text-sm text-destructive">{run.error}</p> : null}
    </div>
  </details>;
}
