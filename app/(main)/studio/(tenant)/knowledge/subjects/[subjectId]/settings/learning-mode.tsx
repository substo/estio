"use client";

import { useActionState } from "react";
import type { KnowledgeLearningMode } from "@/lib/studio/knowledge-learning-mode";

export type LearningModeState = { mode: KnowledgeLearningMode; error?: string; saved?: boolean };

const labels = { auto: "Automatic (default)", ask: "Ask first" };

export function SubjectLearningMode({ mode, save }: {
  mode: KnowledgeLearningMode;
  save?: (state: LearningModeState, form: FormData) => Promise<LearningModeState>;
}) {
  const [state, action, pending] = useActionState(async (previous: LearningModeState, form: FormData) => {
    try {
      return save ? await save(previous, form) : previous;
    } catch {
      return { mode: previous.mode, error: "The learning mode could not be saved. Try again." };
    }
  }, { mode });
  return <section aria-labelledby="subject-learning-mode" className="knowledge-form space-y-2 rounded-[var(--form-radius-block)] border border-[color:var(--form-line)] bg-[color:var(--form-surface)] p-4">
    <h2 id="subject-learning-mode" className="font-semibold text-[color:var(--form-ink)]">Learning mode</h2>
    <p id="subject-learning-help" className="text-sm text-muted-foreground">
      Automatic applies eligible changes. Ask first sends changes to Updates for review. Conflicts always need review.
    </p>
    {save ? <form action={action} className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">
          Subject default
          <select key={state.mode} name="learningMode" defaultValue={state.mode} disabled={pending}
            aria-describedby="subject-learning-help" className="min-h-10 rounded-[var(--form-radius-chip)] border border-[color:var(--form-line)] bg-[color:var(--form-surface)] px-3">
            <option value="auto">{labels.auto}</option>
            <option value="ask">{labels.ask}</option>
          </select>
        </label>
        <button type="submit" className="studio-action studio-action-primary" disabled={pending}>{pending ? "Saving…" : "Save learning mode"}</button>
      </div>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.saved && <p role="status" className="text-sm text-muted-foreground">Learning mode saved.</p>}
    </form> : <p className="text-sm font-medium">{labels[mode]}</p>}
  </section>;
}
