"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useStudioCommand } from "@/app/(main)/studio/_components/use-studio-command";
import { FormButton } from "@/components/form/button";
export function ScheduleRunNowForm({ locationId, scheduleId, version, stateVersion, isScript, ideas, active }: {
  locationId: string; scheduleId: string; version: number; stateVersion: number; isScript: boolean;
  ideas: Array<{ id: string; title: string; version: number }>; active: boolean;
}) {
  const router = useRouter();
  const command = useStudioCommand(`/studio/schedules/api`);
  const [selected, setSelected] = useState<string[]>([]);
  const [mode, setMode] = useState<"run_now" | "enable">("run_now");
  const [confirmed, setConfirmed] = useState(false);
  const [recurring, setRecurring] = useState(false);
  const max = isScript ? 1 : 5;
  async function submit(next: "run_now" | "enable") {
    setMode(next);
    const result = await command.run({ action: next, scheduleId, version, stateVersion, requestId: crypto.randomUUID(),
      ideas: ideas.filter(i => selected.includes(i.id)).map(i => ({ id: i.id, version: Number(i.version) })), confirmPaid: confirmed, confirmRecurringPaid: recurring });
    if (result?.ok) {
      if (next === "enable") { router.refresh(); setRecurring(false); return; }
      router.push(`/studio/content/${result.data.workflow === "script_brief" ? "script-briefs" : "idea-reviews"}/${result.data.reviewId}`);
      router.refresh();
    }
  }
  const ready = selected.length > 0 && !command.pending;
  const runLabel = command.pending && mode === "run_now" ? "Queuing…" : command.retry && mode === "run_now" ? "Retry same request" : "Run now";
  const onLabel = command.pending && mode === "enable" ? "Turning on…" : command.retry && mode === "enable" ? "Retry same request" : "Turn on";
  return <form onSubmit={event => event.preventDefault()} className="fm-panel" style={{ gap: "1rem", padding: "1.25rem" }} aria-labelledby="run-now-title">
    <h2 id="run-now-title" className="fm-h3">Run now</h2>
    <fieldset disabled={command.pending || command.retry} style={{ display: "grid", gap: "0.9rem", border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <legend className="fm-h4" style={{ marginBottom: "0.5rem" }}>Select {isScript ? "one current idea" : "one to five current ideas"}</legend>
      <div style={{ display: "grid", gap: "0.5rem", maxHeight: "18rem", overflowY: "auto" }}>{ideas.map(idea => <label key={idea.id} className="fm-check">
        <input type="checkbox" checked={selected.includes(idea.id)} disabled={!selected.includes(idea.id) && selected.length >= max}
          onChange={event => setSelected(current => event.target.checked ? [...current, idea.id] : current.filter(id => id !== idea.id))} /><span>{idea.title}</span>
      </label>)}</div>
      {!ideas.length ? <p className="fm-body">No current ideas yet. <Link className="fm-link" href="/studio/content">Add an idea in Content</Link> first.</p> : <p className="fm-meta" role="status">{selected.length} of {max} selected</p>}
      <p className="fm-meta">Shows up to 100 recently updated ideas that are not archived. A run uses the saved focus, your idea notes and excerpts from up to three linked records per idea. Script briefs need saved supporting research text. Results are proposals for you to review.</p>
      <label className="fm-check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
        <span>I authorize this paid run using the workspace OpenAI key and budget. Before the provider call it reserves $0.01, then settles the metered usage. If the outcome is uncertain, the hold stays until a manager reviews it.</span></label>
    </fieldset>
    <p className="fm-meta">Running now does not turn the schedule on. Only one run per schedule can be active. Resolve any uncertain charge in Jobs before you start another.</p>
    <div className="fm-decision"><FormButton variant="primary" loading={command.pending && mode === "run_now"} onClick={() => submit("run_now")} disabled={command.retry ? command.pending || mode !== "run_now" : !ready || !confirmed}>{runLabel}</FormButton></div>
    {!active ? <div style={{ display: "grid", gap: "0.75rem", paddingTop: "1rem", borderTop: "1px solid var(--form-line)" }}>
      <h3 className="fm-h4">Turn on</h3>
      <label className="fm-check"><input type="checkbox" checked={recurring} disabled={command.pending || command.retry} onChange={event => setRecurring(event.target.checked)} />
        <span>I authorize recurring paid runs at the saved frequency, with the selected ideas and the workspace OpenAI key and budget, until I turn them off. Each provider call reserves $0.01, then settles the metered usage.</span></label>
      <p className="fm-meta">Recurring runs keep these exact inputs. Editing the draft or its inputs turns the schedule off. A missed time runs at most once, and an active run skips a due time. Turning off stops future paid attempts. It cannot undo a call already in progress.</p>
      <div><FormButton loading={command.pending && mode === "enable"} onClick={() => submit("enable")} disabled={command.retry ? command.pending || mode !== "enable" : !ready || !recurring}>{onLabel}</FormButton></div>
    </div> : null}
    {command.error ? <p role="alert" className="fm-note">{command.error}</p> : null}
  </form>;
}
export function RefreshScheduleHistory() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return <FormButton size="sm" loading={pending} onClick={() => start(() => router.refresh())}>Refresh status</FormButton>;
}

export function SchedulePauseForm({ locationId, scheduleId, version, stateVersion }: {
  locationId: string; scheduleId: string; version: number; stateVersion: number;
}) {
  const router = useRouter();
  const command = useStudioCommand(`/studio/schedules/api`);
  return <form onSubmit={async event => { event.preventDefault(); const result = await command.run({ action: "pause", scheduleId, version, stateVersion, requestId: crypto.randomUUID() }); if (result?.ok) router.refresh(); }} style={{ display: "grid", gap: "0.5rem" }}>
    <div><FormButton type="submit" loading={command.pending}>{command.pending ? "Turning off…" : command.retry ? "Retry turning off" : "Turn off"}</FormButton></div>
    {command.error ? <p role="alert" className="fm-note">{command.error}</p> : null}
  </form>;
}
