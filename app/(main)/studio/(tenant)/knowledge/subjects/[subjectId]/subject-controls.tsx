"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { submitSubjectCommand } from "../actions";

export function SubjectControl({ locationId, topicId, business }: { locationId: string; topicId: string; business?: boolean }) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const isToggle = business !== undefined;
  const label = isToggle ? "Mark as our business" : "Refresh summary";

  async function submit() {
    if (pending) return;
    const key = JSON.stringify([topicId, business]);
    setPending(true);
    setMessage(undefined);
    try {
      const requestId = ids.idFor(key);
      const result = await submitSubjectCommand(locationId, isToggle
        ? { action: "ourBusiness", requestId, subjectId: business ? null : topicId }
        : { action: "refresh", requestId, topicId });
      if (result.ok) {
        ids.complete(key);
        setMessage({ text: isToggle ? business ? "Business designation removed." : "Marked as our business." : "Summary refresh requested.", error: false });
        router.refresh();
      } else {
        setMessage({ text: result.error, error: true });
      }
    } catch {
      setMessage({ text: "The result could not be confirmed. Retry to check the same request.", error: true });
    } finally {
      setPending(false);
    }
  }

  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
    <Button type="button" className="min-h-11" variant={business ? "secondary" : "outline"}
      disabled={pending} aria-pressed={business} onClick={submit}>{pending ? "Saving…" : label}</Button>
    {message ? <p role={message.error ? "alert" : "status"} className={`text-sm ${message.error ? "text-destructive" : "text-muted-foreground"}`}>{message.text}</p> : null}
  </div>;
}
