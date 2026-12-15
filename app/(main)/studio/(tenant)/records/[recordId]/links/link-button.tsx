"use client";
import { useActionState } from "react";
import { FormButton } from "@/components/form/button";
import type { RecordLinkAction } from "@/lib/studio/record-link-policy";
import { changeRecordLinkAction } from "./actions";
export function RecordLinkButton({ locationId, sourceId, targetId, version, operation, title }: {
  locationId: string; sourceId: string; targetId: string; version: number; operation: RecordLinkAction; title: string;
}) {
  const [state, action, pending] = useActionState(changeRecordLinkAction.bind(null, locationId, sourceId, targetId, version, operation), {});
  return <form action={action} style={{ display: "grid", gap: "0.35rem", justifyItems: "end" }}>
    <FormButton type="submit" size="sm" variant={operation === "add" ? "secondary" : "ghost"} loading={pending} aria-label={`${operation === "add" ? "Link" : "Unlink"} ${title}`}>{pending ? "Saving…" : operation === "add" ? "Link record" : "Unlink"}</FormButton>
    {state.error ? <p role="alert" className="fm-note">{state.error}</p> : null}
    {state.success ? <p role="status" className="fm-meta">Link updated.</p> : null}
  </form>;
}
