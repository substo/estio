"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { ConversationLearningStatus, TopicLearningStatus } from "@/lib/studio/knowledge-conversation-learning";
import { useAdaptiveRefresh } from "../../../../_components/auto-refresh";
import { learnTopic, learnTopicStatus } from "./conversation-learning-actions";

export function LearnTopicMenu({ locationId, subjectId, topicId, name, freshness }: {
  locationId: string; subjectId: string; topicId: string; name: string; freshness: TopicLearningStatus;
}) {
  const router = useRouter();
  const request = useRef<string | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<ConversationLearningStatus | null>(null);

  useEffect(() => () => { request.current = null; }, []);

  useAdaptiveRefresh(reading, async () => {
    const current = request.current;
    if (!current) return;
    const result = await learnTopicStatus(locationId, current).catch(() => null);
    if (request.current !== current || !result || result.state === "preparing") return;
    request.current = null;
    setStatus(result);
    setReading(false);
    router.refresh();
  });

  async function start() {
    request.current ??= crypto.randomUUID();
    setError("");
    setStatus(null);
    setReading(true);
    const result = await learnTopic(locationId, subjectId, topicId, request.current).catch(() => ({ error: "Could not confirm the request. Try again." }));
    if (result.error) {
      setError(result.error);
      setReading(false);
    }
  }

  return <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
    <span>{freshness.lastLearned ? <>Last learned <time dateTime={freshness.lastLearned}>{freshness.lastLearned.slice(0, 10)}</time></> : "Never learned"}</span>
    <span>{freshness.newConversations} new {freshness.newConversations === 1 ? "conversation" : "conversations"}</span>
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="size-8"
        aria-label={`Learning actions for ${name}`}><MoreHorizontal className="size-4" aria-hidden="true" /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={reading} onSelect={() => void start()}>Learn this topic</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {reading && <span role="status">Reading conversations…</span>}
    {error && <span role="alert">{error}</span>}
    {status?.state === "ready" && <Link className="font-medium text-primary underline" href={status.href}>Review {status.proposed} {status.proposed === 1 ? "update" : "updates"}</Link>}
    {status?.state === "none" && <span role="status">No new updates</span>}
    {status?.state === "stopped" && <span role="status">The Mac couldn’t finish learning this topic.</span>}
  </div>;
}
