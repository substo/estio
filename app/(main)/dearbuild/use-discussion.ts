"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useCommittedCallback } from "./use-committed-callback";
import { z } from "zod";
import { threadIdPattern } from "@/lib/build/conversations";
import { planningId } from "@/lib/build/subject-discussions-api";
import { savedPlan } from "@/lib/build/talk-subject";
import { useBuildRequests } from "./access-boundary";
import type { DiscussionView } from "./product-discussions";
import type { PastTalk, Talk, TalkView } from "./talk";

const time = z.string().datetime({ precision: 3 });
const detail = z.object({
  id: planningId, state: z.enum(["queued", "thinking", "idle", "waiting", "error"]),
  threadId: z.string().regex(threadIdPattern).nullable(), title: z.string(),
  projectId: z.literal("estio-pilot").optional(), base: z.string().nullable().optional(), createdAt: time.optional(),
  profile: z.object({ id: z.string().optional(), model: z.string().optional() }).nullable(),
  messages: z.array(z.object({
    id: z.string(), role: z.enum(["owner", "agent"]), text: z.string(),
    at: z.string().optional(), sent: z.boolean().optional(),
  }).strict()).max(1000),
  plan: savedPlan, error: z.string().nullable(), updatedAt: time,
}).strict();

function checked(value: unknown, { item, target }: DiscussionView) {
  const parsed = detail.safeParse(value);
  if (!parsed.success) return;
  const talk = parsed.data, plan = talk.plan, subject = plan?.subject;
  if (talk.id !== item.talkId || talk.threadId === talk.id || !plan || plan.archived || plan.executionJobId ||
      !subject || subject.id !== target.id || subject.app !== target.app || subject.revision !== item.subjectRevision ||
      (plan.items.length ? !talk.threadId || !plan.runId.trim() : plan.runId !== "") ||
      plan.started.length > plan.items.length || new Set(plan.started).size !== plan.started.length) return;
  return talk;
}

type Visit = {
  view: DiscussionView; sequence: number; floor: string; thread?: string;
  talk?: Talk; writing: boolean;
};

// A Product open never borrows a transcript from the workspace or a previous
// sheet. A later snapshot can veto the destination but cannot supply the detail.
export function useDiscussion(view: DiscussionView | undefined, talks: Talk[], past: PastTalk[],
  isCurrentView: (view: TalkView) => boolean, setView: (view: TalkView) => void, requireReview: (ids: string[]) => void) {
  const { readDiscussion, isDenied } = useBuildRequests();
  const writes = useRef(new Map<string, Promise<void>>());
  const visit = useRef<Visit | null>(null);
  const [loaded, setLoaded] = useState<{ view: DiscussionView; talk: Talk }>();
  const [behind, setBehind] = useState(false);

  function current() {
    const active = visit.current;
    return view && active?.view === view && isCurrentView(view) && view.current() && !isDenied() ? active : null;
  }

  function fail() {
    if (!view || !current()) return;
    visit.current = null;
    setView(null);
    view.conflict();
  }

  function accept(value: unknown) {
    const active = current();
    if (!active) return;
    const talk = checked(value, active.view);
    if (!talk || talk.updatedAt < active.floor || (active.thread && active.thread !== talk.threadId)) {
      fail();
      return;
    }
    active.floor = talk.updatedAt;
    active.thread = talk.threadId ?? undefined;
    active.talk = talk;
    active.view.latest.set(talk.id, { updatedAt: talk.updatedAt, threadId: talk.threadId });
    if (talk.plan?.subjectReview) requireReview([talk.id]);
    setLoaded({ view: active.view, talk });
    setBehind(false);
    return talk;
  }

  useLayoutEffect(() => {
    setLoaded(undefined);
    setBehind(false);
    if (!view) return;
    const known = view.latest.get(view.item.talkId);
    const floor = known && known.updatedAt > view.item.updatedAt ? known.updatedAt : view.item.updatedAt;
    visit.current = { view, sequence: 0, floor, thread: known?.threadId ?? undefined, writing: false };
    return () => { visit.current = null; };
  }, [view]);

  const checkSnapshot = useCommittedCallback(() => {
    const active = current();
    if (!active) return;
    const id = active.view.item.talkId;
    const matches = talks.filter(t => t.id === id);
    if (past.some(t => t.id === id) || matches.length > 1) return fail();
    if (!matches.length) return;
    const listed = checked(matches[0], active.view);
    if (!listed) return fail();
    if (listed.updatedAt < active.floor) return;
    if (active.thread && listed.threadId !== active.thread) return fail();
    active.floor = listed.updatedAt;
    active.thread = listed.threadId ?? undefined;
    if (active.talk && active.talk.updatedAt < active.floor) setBehind(true);
  });
  useLayoutEffect(() => { checkSnapshot(); }, [talks, past, checkSnapshot]);

  const refresh = useCommittedCallback(async (opening: boolean) => {
    const active = current();
    if (!active || active.writing || (!opening && !active.talk)) return;
    const id = active.view.item.talkId;
    // A previous sheet can still be sending a reply. Never accept a detail
    // requested before that write settled as the new sheet's starting point.
    const pending = writes.current.get(id);
    if (pending) await pending;
    if (active !== current()) return;
    const sequence = ++active.sequence;
    try {
      const value = await readDiscussion(id);
      if (active === current() && sequence === active.sequence) accept(value);
    } catch {
      if (active === current() && sequence === active.sequence) fail();
    }
  });
  useEffect(() => {
    if (!view) return;
    void refresh(true);
    const timer = setInterval(() => void refresh(false), 4000);
    return () => clearInterval(timer);
  }, [view, refresh]);

  const talk = view && loaded?.view === view ? loaded.talk : undefined;
  function beginWrite() {
    const active = current();
    if (!active || active.writing || !talk || active.talk !== talk || talk.updatedAt < active.floor ||
        active.view.item.review || active.view.item.subjectRevision !== active.view.target.revision ||
        talk.plan?.subjectReview) return false;
    active.writing = true;
    active.sequence++;
    const id = talk.id;
    let finish!: () => void;
    writes.current.set(id, new Promise<void>(resolve => { finish = resolve; }));
    return () => {
      active.writing = false;
      writes.current.delete(id);
      finish();
    };
  }
  return { talk, behind, accept, fail, beginWrite };
}
