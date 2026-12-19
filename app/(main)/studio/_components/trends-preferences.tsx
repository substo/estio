"use client";

import { useEffect, useId, useState } from "react";
import { FormButton } from "@/components/form/button";
import { FormDialog } from "@/components/form/overlays";
import type {
  RankingPreferenceBoard, RankingPreferenceCommand, RankingPreferenceSaveResponse, RankingPreferenceValues,
} from "@/lib/studio/trends/ranking/preferences";
import { trendsApi } from "./trends-api";

type Scope = RankingPreferenceCommand["scope"];
const FIELDS = [
  ["topics", "Topics"], ["markets", "Markets"], ["languages", "Language codes"],
  ["excludedTopics", "Excluded topics"], ["excludedMarkets", "Excluded markets"], ["excludedLanguages", "Excluded language codes"],
] as const;
type Draft = Record<typeof FIELDS[number][0], string> & { aliases: { topic: string; phrases: string }[] };
const lines = (value: string) => value.split("\n").map(line => line.trim()).filter(Boolean);
const asDraft = (values: RankingPreferenceValues): Draft => ({
  topics: values.topics.join("\n"), markets: values.markets.join("\n"), languages: values.languages.join("\n"),
  excludedTopics: values.excludedTopics.join("\n"), excludedMarkets: values.excludedMarkets.join("\n"),
  excludedLanguages: values.excludedLanguages.join("\n"),
  aliases: values.aliases.map(alias => ({ topic: alias.topic, phrases: alias.phrases.join("\n") })),
});
const asValues = (draft: Draft): RankingPreferenceValues => ({
  topics: lines(draft.topics), markets: lines(draft.markets), languages: lines(draft.languages),
  excludedTopics: lines(draft.excludedTopics), excludedMarkets: lines(draft.excludedMarkets), excludedLanguages: lines(draft.excludedLanguages),
  aliases: draft.aliases.filter(alias => alias.topic.trim() || alias.phrases.trim())
    .map(alias => ({ topic: alias.topic.trim(), phrases: lines(alias.phrases) })),
});

export function TrendsPreferences({ locationId, tenantWord }: { locationId: string; tenantWord: string }) {
  const [open, setOpen] = useState(false);
  return <FormDialog open={open} onOpenChange={setOpen} wide title="Trend preferences"
    description="Choose which topics, markets and languages to use for recommendations."
    trigger={<FormButton variant="secondary" size="sm">Preferences</FormButton>}>
    {open ? <PreferencesForm locationId={locationId} tenantWord={tenantWord} /> : null}
  </FormDialog>;
}

function PreferencesForm({ locationId, tenantWord }: { locationId: string; tenantWord: string }) {
  const id = useId();
  const [board, setBoard] = useState<RankingPreferenceBoard | null>(null);
  const [scope, setScope] = useState<Scope>("personal");
  const [drafts, setDrafts] = useState<Record<Scope, Draft> | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);

  async function load() {
    setPending(true); setError(""); setNotice("");
    const result = await trendsApi<RankingPreferenceBoard>(locationId, "preferences");
    setPending(false);
    if (!result.ok) { setError(result.error); return; }
    setConflict(false);
    setBoard(result.data);
    setDrafts({ personal: asDraft(result.data.personal), team: asDraft(result.data.team) });
  }

  useEffect(() => { void load(); }, [locationId]);

  function update(patch: Partial<Draft>) {
    setDrafts(current => current ? { ...current, [scope]: { ...current[scope], ...patch } } : current);
    setNotice("");
  }

  const draft = drafts?.[scope];
  const editable = scope === "personal" || Boolean(board?.canManageTeam);
  const disabled = pending || conflict || !editable;
  async function save() {
    if (!board || !draft || disabled) return;
    setPending(true); setError(""); setNotice("");
    const command: RankingPreferenceCommand = { scope, expectedVersion: board[scope].version, preferences: asValues(draft) };
    const result = await trendsApi<RankingPreferenceSaveResponse>(locationId, "preferences", { method: "POST", body: command });
    setPending(false);
    if (result.ok) {
      const { scope: saved, preferences } = result.data;
      setBoard(current => current ? { ...current, [saved]: preferences } : current);
      setDrafts(current => current ? { ...current, [saved]: asDraft(preferences) } : current);
      setNotice("Preferences saved. Use Show new picks to apply them.");
    } else if (result.status === 409) {
      setConflict(true);
      setError("Preferences changed. Reload the latest values before you save again. Reloading clears unsaved edits.");
    } else setError(result.error.replace(/\bLocation\b/g, tenantWord));
  }

  function addSuggestions() {
    if (!board || !draft) return;
    const merged = (field: keyof RankingPreferenceBoard["suggestions"]) =>
      [...new Set([...lines(draft[field]), ...board.suggestions[field]])].join("\n");
    update({ topics: merged("topics"), markets: merged("markets"), languages: merged("languages") });
  }

  if (!board || !draft) return <>
    {error ? <p role="alert" className="trends-error">{error}</p> : <p className="fm-meta">Loading preferences…</p>}
    {error ? <div><FormButton variant="secondary" onClick={() => void load()}>Reload preferences</FormButton></div> : null}
  </>;
  const hasSuggestions = Object.values(board.suggestions).some(values => values.length > 0);
  return <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void save(); }}>
    <label className="grid gap-1">
      <span className="fm-meta">Apply to</span>
      <select className="fm-field" value={scope} disabled={pending || conflict} onChange={event => { setScope(event.target.value as Scope); setNotice(""); setError(""); }}>
        <option value="personal">My picks</option><option value="team">Team picks</option>
      </select>
    </label>
    {!editable ? <p className="fm-meta">A {tenantWord} admin can edit team preferences.</p> : null}
    {editable && hasSuggestions ? <div>
      <FormButton variant="secondary" size="sm" disabled={disabled} onClick={addSuggestions}>Fill from confirmed profile</FormButton>
      <p className="fm-meta">Edit the suggested values before you save.</p>
    </div> : null}
    <p className="fm-meta">Enter one value per line. Use language codes such as en or en-GB. Exclusions apply to ranked picks.</p>
    <div className="trends-preference-grid">
      {FIELDS.map(([field, label]) => <div key={field} className="grid min-w-0 gap-1">
        <label className="fm-meta" htmlFor={`${id}-${field}`}>{label}</label>
        <textarea id={`${id}-${field}`} className="fm-field" rows={2} value={draft[field]} disabled={disabled} onChange={event => update({ [field]: event.target.value })} />
      </div>)}
    </div>
    <fieldset className="grid min-w-0 gap-2" disabled={disabled}>
      <legend className="fm-h4">Topic aliases</legend>
      <p className="fm-meta">Add other phrases that mean the same thing. Enter one phrase per line.</p>
      {draft.aliases.map((alias, index) => <div key={index} className="trends-preference-grid">
        <label className="grid min-w-0 gap-1"><span className="fm-meta">Topic {index + 1}</span>
          <input className="fm-field" maxLength={80} value={alias.topic} onChange={event => update({ aliases: draft.aliases.map((row, i) => i === index ? { ...row, topic: event.target.value } : row) })} />
        </label>
        <div className="grid min-w-0 gap-1">
          <label className="fm-meta" htmlFor={`${id}-phrases-${index}`}>Phrases {index + 1}</label>
          <textarea id={`${id}-phrases-${index}`} className="fm-field" rows={2} value={alias.phrases} onChange={event => update({ aliases: draft.aliases.map((row, i) => i === index ? { ...row, phrases: event.target.value } : row) })} />
        </div>
        <div><FormButton variant="ghost" size="sm" aria-label={`Remove alias ${index + 1}`} onClick={() => update({ aliases: draft.aliases.filter((_, i) => i !== index) })}>Remove alias</FormButton></div>
      </div>)}
      <div><FormButton variant="secondary" size="sm" disabled={disabled || draft.aliases.length >= 20} onClick={() => update({ aliases: [...draft.aliases, { topic: "", phrases: "" }] })}>Add alias</FormButton></div>
    </fieldset>
    {error ? <p className="trends-error" role="alert">{error}</p> : null}
    {notice ? <p className="fm-meta" role="status">{notice}</p> : null}
    <div className="trends-actions">
      {editable ? <FormButton variant="primary" type="submit" loading={pending} disabled={disabled}>Save preferences</FormButton> : null}
      {conflict ? <FormButton variant="secondary" loading={pending} onClick={() => void load()}>Reload preferences</FormButton> : null}
    </div>
  </form>;
}
