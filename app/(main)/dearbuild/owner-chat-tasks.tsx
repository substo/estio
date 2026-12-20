"use client";

import { useState } from "react";
import { FormButton } from "@/components/form";
import type { ChatSnapshot } from "@/lib/build/owner-chat-api";
import { labels, nextCommand, routeLabel, type Command, type Preferences, type Route, type TaskOptions, type Workflow } from "@/lib/build/chat-task";

const names = { plan: "Planning", easy: "Simple changes", standard: "Standard changes", hard: "Complex changes", verify: "Verification" };
function Model({ title, choices, value, select }: { title: string; choices: Route[]; value: Route; select: (v: Route) => void }) {
  return <label className="fm-label min-w-0">
    <span>{title}</span>
    <select className="fm-field !w-full" value={value} onChange={event => select(event.target.value as Route)}>
      {!choices.includes(value) && <option disabled value={value}>{routeLabel(value)} unavailable</option>}
      {choices.map(r => <option key={r} value={r}>{routeLabel(r)}</option>)}
    </select>
  </label>;
}

export function ModelGrid({ models, choices, set }: {models: Preferences; choices: Route[]; set: (m: Preferences) => void}) {
  return <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
    {(Object.keys(names) as (keyof Preferences)[]).map(k =>
      <Model key={k} title={names[k]} choices={choices} value={models[k]} select={v => set({ ...models, [k]: v })} />)}
  </div>;
}

export function TaskSettings({ options, choices, set }: {options: TaskOptions; choices: Route[]; set: (o: TaskOptions) => void}) {
  return <fieldset className="w-full min-w-0 space-y-3 rounded-xl bg-form-soft p-3 text-sm">
    <legend className="sr-only">Task settings</legend>
    <label className="fm-label"><span>Implementation</span>
      <select className="fm-field !w-full" value={options.execution}
        onChange={e => set({ ...options, execution: e.target.value as TaskOptions["execution"] })}>
        <option value="single">One change</option>
        <option value="steps">Step by step</option>
        <option value="agents">One subagent per step</option>
      </select>
    </label>
    <details>
      <summary className="cursor-pointer font-medium">Model plan · {routeLabel(options.models.plan)}</summary>
      <div className="mt-3"><ModelGrid choices={choices} models={options.models} set={models => set({ ...options, models })} /></div>
    </details>
    {options.mode === "auto" ? <>
      <label className="flex items-center gap-2"><input type="checkbox" checked={options.push}
        onChange={e => set({ ...options, push: e.target.checked })} />Push the task branch after verification</label>
      <p>Start authorizes planning, edits, tests and local commits. T3 may ask for permission. Deployment needs separate approval.</p>
    </> : <p>Review the plan before edits. Approve each step, verification and push separately.</p>}
    <p className="text-form-muted">T3 works in an isolated checkout. The planner selects each step’s difficulty.</p>
  </fieldset>;
}

export function TaskReport({ w }: { w: Workflow }) {
  const result = w.result;
  return <div className="space-y-2 text-sm">
    <p className="font-semibold">{labels[w.stage]} · {routeLabel(w.route)}{w.automatic && " · Automatic"}</p>
    {result && <>
      {!result.ok && <strong>Stopped for review</strong>}
      <p>{result.what}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-form-muted">Why</dt><dd>{result.why}</dd>
        <dt className="text-form-muted">How</dt><dd>{result.how}</dd>
        <dt className="text-form-muted">Checks</dt><dd>{result.checks}</dd>
      </dl>
      {w.stage === "plan" && <ol className="list-decimal space-y-2 pl-4">
        {w.steps.map((s,i) => <li key={i}>{s.title}
          <div className="text-form-muted">{s.difficulty} · {routeLabel(w.options.models[s.difficulty])}</div></li>)}
      </ol>}
      {w.stage === "plan" && <p>Verification · {routeLabel(w.options.models.verify)}</p>}
      {w.head && <p className="font-mono text-xs text-form-muted">{w.head.slice(0,12)}</p>}
    </>}
  </div>;
}

export function TaskAction({ w, choices, disabled, submit }: {
  w: Workflow; choices: Route[]; disabled: boolean; submit: (command: Command) => void;
}) {
  const next = nextCommand(w);
  const [picked, pick] = useState<Route>();
  const [approved, approve] = useState(false);
  if (!next || next.stage === "plan") return w.stage === "ship" && w.result?.ok
    ? <p role="status">Release requested. Check Recent changes for publication evidence.</p> : null;
  const model = picked ?? ("route" in next ? next.route : w.route);
  const deploying = next.stage === "ship";
  const label = next.stage === "implement" ? (w.stage === "plan" ? "Approve plan and implement" : "Implement next step")
    : next.stage === "verify" ? "Verify changes" : deploying ? "Request deployment" : "Push task branch";
  return <div className="space-y-3 rounded-xl bg-form-soft p-3 text-sm">
    {"route" in next && <Model title={next.stage === "implement" ? "Implementation model" : "Review model"}
      choices={choices} value={model} select={pick} />}
    {next.stage === "implement" && <p>Run tests and commit the approved step locally.</p>}
    {next.stage === "verify" && <p>Review the complete change in the same conversation. Choose another model for a second opinion.</p>}
    {deploying && <label className="flex items-start gap-2"><input type="checkbox" checked={approved}
      onChange={e => approve(e.target.checked)} />
      <span className="min-w-0 [overflow-wrap:anywhere]">I approve one guarded production release request for <code>{next.head}</code>.</span>
    </label>}
    {!choices.includes(model) && <p role="status">Check the Mac and model availability before continuing.</p>}
    <FormButton variant="primary" size="sm" disabled={disabled || !choices.includes(model) || deploying && !approved}
      onClick={() => submit("route" in next ? { ...next, route: model } : next)}>{label}</FormButton>
  </div>;
}

export function RecentChanges({ changes, open }: {changes: NonNullable<ChatSnapshot["changes"]>; open: (id: string) => void}) {
  const states = { published: "Published", committed: "Local commit", pushed: "Pushed", requested: "Release requested" };
  return <section className="mb-4 min-w-0 rounded-2xl bg-form-surface p-4">
    <h2 className="font-semibold">Recent changes</h2>
    {!changes.length && <p className="mt-2 text-sm text-form-muted">Completed Ask AI changes will appear here.</p>}
    <div className="divide-y divide-form-line">{changes.map(c => <details key={c.revision} className="py-3 text-sm [overflow-wrap:anywhere]">
      <summary className="cursor-pointer"><span className="font-medium">{c.what}</span>
        <span className="mt-1 block text-xs text-form-muted">{states[c.state]} · {c.app === "both" ? "Both editions" : c.app === "estio" ? "Estio" : "Substo"} · {new Date(c.at).toLocaleString()} · {c.revision.slice(0,9)}</span>
      </summary>
      <dl className="my-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt>Why</dt><dd>{c.why}</dd><dt>How</dt><dd>{c.how}</dd><dt>Checks</dt><dd>{c.checks}</dd>
      </dl>
      {c.thread && <FormButton size="sm" onClick={() => c.thread && open(c.thread)}>Open task</FormButton>}
    </details>)}</div>
  </section>;
}
