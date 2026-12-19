"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { FormButton } from "@/components/form";
import type { OwnerOverview } from "@/lib/build/product-overview-api";
import { ownerDiscussions, type OwnerDiscussions, type OwnerDiscussionsRequest } from "@/lib/build/subject-discussions-api";
import { memoryKey } from "./memory-page";
import { memoryError, type ProductMemorySession } from "./product-memory";
import { editionName } from "./talk-selection";

export type DiscussionView = {
  mode: "discussion";
  target: OwnerDiscussions["target"];
  item: OwnerDiscussions["items"][number];
  current: () => boolean;
  conflict: () => void;
  latest: Map<string, { updatedAt: string; threadId: string | null }>;
  draft: string;
  saveDraft: (text: string) => void;
};
export type DiscussionActions = {
  open: (view: DiscussionView) => () => void;
  reviews: ReadonlySet<string>;
  requireReview: (ids: string[]) => void;
};
type Read = "loading" | "invalid" | "unavailable" | OwnerDiscussions;
const statusText = {
  verified: "These links passed the checks. Other discussions may exist.",
  unknown: "No verified link was found. Other discussions may exist.",
  review: "Some links need review or could not be checked. Other discussions may exist.",
};

export function ProductDiscussions({ subject, session, selection, conflict }: {
  subject: OwnerOverview["subject"]; session: ProductMemorySession; selection: symbol; conflict: () => void;
}) {
  const { id, revision, app, kind, name, scope } = subject;
  const target = { subjectId: id, nodeRevision: revision, kind, app };
  const key = memoryKey(target);
  const region = useId();
  const [result, setResult] = useState<Read>();
  const latest = useRef<DiscussionView["latest"]>(new Map()).current;
  const request = useRef<symbol | null>(null);
  const closeSheet = useRef<(() => void) | undefined>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = () => session.isActive(selection) && session.canRequest() &&
    session.targetIsCurrent(target, { name, availableIn: scope });
  useLayoutEffect(() => () => {
    request.current = null;
    closeSheet.current?.();
  }, []);

  function close() {
    request.current = null;
    closeSheet.current?.();
    setResult(undefined);
    trigger.current?.focus();
  }

  async function load() {
    if (!selected()) return;
    const token = Symbol();
    request.current = token;
    const current = () => token === request.current && selected();
    trigger.current?.focus();
    if (session.rejectedDiscussions.has(key)) return setResult("invalid");
    setResult("loading");
    const input: OwnerDiscussionsRequest = { action: "discussions", target: { id, revision, app } };
    try {
      const value = await session.request(input);
      if (!current()) return;
      const parsed = ownerDiscussions.safeParse(value);
      if (!parsed.success || parsed.data.target.id !== id || parsed.data.target.revision !== revision ||
          parsed.data.target.app !== app) return setResult("unavailable");
      session.discussions.requireReview(parsed.data.items.filter(item => item.review).map(item => item.talkId));
      setResult(parsed.data);
    } catch (error) {
      if (!current()) return;
      if (memoryError(error, 409, "Product memory conflict")) conflict();
      else if (memoryError(error, 400, "Invalid product memory request")) {
        session.rejectedDiscussions.add(key);
        setResult("invalid");
      } else setResult("unavailable");
    }
  }

  function open(list: OwnerDiscussions, item: DiscussionView["item"]) {
    const token = request.current;
    const current = () => !!token && request.current === token && selected();
    if (!current()) return;
    const draftKey = JSON.stringify([key, item.talkId, item.subjectRevision]);
    closeSheet.current = session.discussions.open({
      mode: "discussion", target: list.target, item, current, conflict, latest,
      draft: session.replies.get(draftKey) ?? "",
      saveDraft(text) {
        if (!current()) return;
        if (text) session.replies.set(draftKey, text);
        else session.replies.delete(draftKey);
      },
    });
  }

  return <div className="space-y-2" onKeyDown={event => {
    if (result && event.key === "Escape") { event.stopPropagation(); close(); }
  }}>
    <FormButton ref={trigger} size="sm" aria-expanded={!!result} aria-controls={result ? region : undefined}
      onClick={() => result ? close() : void load()}>Open discussions</FormButton>
    {result && <div id={region} role="group" aria-label={editionName[app] + " discussions"} className="space-y-2">
      {result === "loading" && <p role="status">Checking open discussions…</p>}
      {result === "invalid" && <p role="alert">DearBuild rejected this request. Check the Product record and edition before selecting again.</p>}
      {result === "unavailable" && <>
        <p role="alert">Couldn’t load open discussions.</p>
        <FormButton size="sm" onClick={() => void load()}>Retry discussions</FormButton>
      </>}
      {typeof result === "object" && <>
        <div role="status" className="text-muted-foreground">
          <p>{statusText[result.status]}</p>
          {result.truncated && <p>The search reached its limit. Results may be incomplete.</p>}
        </div>
        {!!result.items.length && <ol className="space-y-1">
          {result.items.map((item, index) => <li key={item.talkId}>
            <FormButton size="sm" className="!h-auto !whitespace-normal !rounded-lg !py-2 text-left" aria-haspopup="dialog"
              onClick={() => open(result, item)}>
              <span>Discussion {index + 1} · Updated <time dateTime={item.updatedAt}>
                {new Date(item.updatedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "medium" })}
              </time><span className="block text-xs">Product revision {item.subjectRevision}
                {(item.review || session.discussions.reviews.has(item.talkId)) && " · Review required"}</span></span>
            </FormButton>
          </li>)}
        </ol>}
      </>}
    </div>}
  </div>;
}
