"use client";
import { useActionState, useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AiRoutingBudget } from "@/lib/ai/routing-store";
import { saveBudgetAction } from "./actions";

type State = { error?: string; saved?: string };
function Status({ state }: { state: State }) {
  if (state.error) return <p role="alert" className="text-sm text-destructive">{state.error}</p>;
  return state.saved ? <p role="status" className="text-sm text-muted-foreground">{state.saved}</p> : null;
}

export function BudgetForm({ locationId, budget }: { locationId: string; budget: AiRoutingBudget }) {
  const [state, action, pending] = useActionState(saveBudgetAction.bind(null, locationId), {});
  const id = useId();
  const fields = [
    { name: "monthlyBudget", label: "Monthly Location cap", micros: budget.capMicros },
    { name: "dailyBudget", label: "Daily Location cap", micros: budget.limits?.dailyMicros },
    { name: "openaiMonthlyBudget", label: "Monthly OpenAI cap", micros: budget.limits?.openaiMonthlyMicros },
    { name: "geminiMonthlyBudget", label: "Monthly Gemini cap", micros: budget.limits?.geminiMonthlyMicros },
  ];
  return <form action={action} className="space-y-3">
    <fieldset className="grid gap-3 sm:grid-cols-2" aria-describedby={`${id}-help`}>
      <legend className="mb-2 text-sm font-medium">Spending caps (US dollars)</legend>
      {fields.map(({ name, label, micros }) => <div key={name} className="min-w-0 space-y-1">
        <Label htmlFor={`${id}-${name}`}>{label}</Label>
        <Input key={micros ?? "unset"} id={`${id}-${name}`} name={name} inputMode="decimal" maxLength={12}
          required={name === "monthlyBudget"} defaultValue={micros == null ? "" : (micros / 1_000_000).toFixed(2)} />
      </div>)}
    </fieldset>
    <p id={`${id}-help`} className="text-xs text-muted-foreground">Enter 0 to block spending at a cap. Leave an optional cap blank to use the other caps. Periods follow UTC.</p>
    <label className="flex items-start gap-2 text-sm">
      <input key={String(budget.limits?.paidFallbackEnabled)} className="mt-1" type="checkbox" name="paidFallbackEnabled"
        defaultChecked={budget.limits?.paidFallbackEnabled} aria-describedby={`${id}-fallback`} />
      Allow paid API fallback for supported tasks
    </label>
    <p id={`${id}-fallback`} className="text-xs text-muted-foreground">Applies to API keys in the Location order. Knowledge agents on your Mac have a $0 API budget.</p>
    <fieldset className="grid gap-3 sm:grid-cols-2" aria-describedby={`${id}-knowledge-help`}>
      <legend id="knowledge-run-limits" className="mb-2 scroll-mt-20 text-sm font-medium">Knowledge limits per run</legend>
      {[
        { name: "knowledgeTokens", label: "Maximum tokens", value: budget.knowledge?.tokens, mode: "numeric" },
        { name: "knowledgeSeconds", label: "Maximum active seconds", value: budget.knowledge?.seconds, mode: "numeric" },
        { name: "knowledgeUsd", label: "Hosted synthesis cap (USD)", value: budget.knowledge?.paidMicros == null ? null : budget.knowledge.paidMicros / 1_000_000, mode: "decimal" },
      ].map(({ name, label, value, mode }) => <div key={name} className="min-w-0 space-y-1">
        <Label htmlFor={`${id}-${name}`}>{label}</Label>
        <Input key={value ?? "unset"} id={`${id}-${name}`} name={name} inputMode={mode as "numeric" | "decimal"}
          maxLength={10} defaultValue={value == null ? "" : name === "knowledgeUsd" ? value.toFixed(6) : value} />
      </div>)}
    </fieldset>
    <p id={`${id}-knowledge-help`} className="text-xs text-muted-foreground">
      Applies to Knowledge agents and hosted summaries. Leave a field blank to use its built-in limit.
      Enter 0 for the hosted cap to block paid summary calls.
    </p>
    <Status state={state} />
    <Button type="submit" size="sm" disabled={pending}>{pending ? "Saving…" : "Save limits"}</Button>
  </form>;
}
