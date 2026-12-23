"use client";

import { useState } from "react";
import { revisionRequest, routeLabel, type Preferences, type Route, type Workflow } from "@/lib/build/chat-task";
import type { ChatSnapshot } from "@/lib/build/owner-chat-api";

export const modelRoles = { plan:"Planning", easy:"Simple changes", standard:"Standard changes", hard:"Complex changes", verify:"Verification" };

// Keep the choice local to this turn. A refreshed account version requires
// another explicit choice, even if the owner is still editing the correction.
export function useRevisionModels(w:Workflow, choices:Route[], profile:ChatSnapshot["preferences"], stopped=false) {
  const [selected, select]=useState<string>();
  const previous=w.options.models;
  const missing=!choices.includes(previous.plan);
  const saved=profile?.settings?.models;
  const changed=saved ? (Object.keys(modelRoles) as (keyof Preferences)[]).filter(key=>saved[key]!==previous[key]) : [];
  const offered=profile && saved && changed.length && choices.includes(saved.plan)
    ? {version:profile.version,models:saved} : undefined;
  const checked=!!selected && selected===offered?.version;
  const request=revisionRequest(w,stopped,checked ? offered : undefined);
  const available=!!request && choices.includes(request.options.models.plan) && (!selected || checked);
  const control=<div className="space-y-2 text-sm [overflow-wrap:anywhere]">
    {missing && <p role="status">{routeLabel(previous.plan)} is unavailable.
      {!offered && " Save an available planning model in Settings or reconnect the Mac."}</p>}
    {offered ? <>
      <label className="flex items-start gap-2">
        <input className="mt-1" type="checkbox" checked={checked}
          onChange={event=>select(event.target.checked ? offered.version : undefined)} />
        Use saved model preferences for the revised plan
      </label>
      <ul className="text-form-muted">{changed.map(key=><li key={key}>{modelRoles[key]} · {routeLabel(offered.models[key])}</li>)}</ul>
      {checked && <p>Review the new plan before edits. Your step limit and reviewer stay the same.</p>}
    </> : null}
    {!!selected && !checked && !missing && <button type="button" className="underline" onClick={()=>select(undefined)}>
      Keep original model preferences
    </button>}
  </div>;
  return {request,available,showRecovery:missing || !!selected,resetModels:()=>select(undefined),
    control:missing || offered || selected ? control : null};
}
