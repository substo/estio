"use client";
import { useEffect, useRef, useState } from "react";
import type { AgentTurnView } from "@/lib/studio/agent";
import type { VideoBriefCommand } from "@/lib/studio/video-creation-context";
import { brainstormIdeas } from "@/lib/studio/brainstorm-round";
import { changeReaction, readBrainstormSession, recentLimit, withRecentReactions,
  type BrainstormSession, type Reaction, type VideoScope } from "@/lib/studio/brainstorm-session";
import { studioTextConsent } from "@/lib/studio/text-provider";
import { useStudioTenantHeaders } from "./studio-tenant-context";

const api = "/studio/assistant/agent/api";
type RequestData = <T>(path: string, body?: object) => Promise<T>;
type Turn = AgentTurnView & { videoScope?: VideoScope };
class Unavailable extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

function restore(key?: string) {
  try { if (key) return readBrainstormSession(JSON.parse(localStorage.getItem(key) ?? "null")); }
  catch { /* Optional local resume. */ }
  return null;
}

/** One explicit interaction admits one turn. Prior rounds are read-only unless an admitted turn still needs to finish. */
export function useBrainstormRound(source: { id: string; version: number }, key: string | undefined,
  matchesMaterial: (scope: VideoScope) => Promise<boolean>) {
  const tenant = useStudioTenantHeaders()["X-Studio-Tenant"];
  const [session, setSession] = useState<BrainstormSession | null>(null);
  const [ready, setReady] = useState(false);
  const [turn, setTurn] = useState<Turn>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState<(() => void) | null>(null);
  const active = useRef<AbortController | null>(null);
  const titles = useRef(new Map<string, string>());
  useEffect(() => {
    setSession(restore(key));
    setReady(true);
    return () => { active.current?.abort(); active.current = null; };
  }, [key]);
  function keep(s: BrainstormSession | null) {
    setSession(s);
    if (key) try {
      if (s) localStorage.setItem(key, JSON.stringify(s)); else localStorage.removeItem(key);
      setNotice("");
    } catch { setNotice("This browser could not save your changes. They may be lost on reload."); }
  }
  type Task = (request: RequestData, signal: AbortSignal) => Promise<void>;
  async function perform(task: Task) {
    if (active.current) return;
    const controller = active.current = new AbortController();
    setBusy(true); setError(""); setRetry(null);
    try {
      await task(async (path, body) => {
        controller.signal.throwIfAborted();
        const response = await fetch(path, { method: body ? "POST" : "GET", cache: "no-store",
          headers: { "X-Studio-Tenant": tenant, "Content-Type": "application/json" },
          body: body && JSON.stringify(body), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]) });
        const data = await response.json();
        controller.signal.throwIfAborted();
        if (!response.ok) {
          if (response.status >= 500) throw Error();
          throw new Unavailable(data.error || "Could not open this brainstorm.", response.status);
        }
        return data;
      }, controller.signal);
    } catch (e) {
      if (controller.signal.aborted) return;
      if (e instanceof Unavailable) setError(e.message);
      else {
        setError("We lost contact. Retry to check the same request.");
        setRetry(() => () => void perform(task));
      }
    } finally {
      if (controller === active.current) { active.current = null; setBusy(false); }
    }
  }

  async function fetchTurn(request: RequestData, signal: AbortSignal, recordId: string, turnId: string, advance = false) {
    const { turn } = await request<{ turn: Turn }>(advance ? api : api + "?turnId=" + encodeURIComponent(turnId),
      advance ? { action: "advance", turnId } : undefined);
    const scope = turn?.videoScope;
    if (turn?.id !== turnId || !scope || scope.recordId !== recordId || scope.sourceId !== source.id ||
      scope.sourceVersion !== source.version || !await matchesMaterial(scope)) {
      throw new Unavailable("This round no longer matches the video or draft. Choose another round or start fresh.");
    }
    signal.throwIfAborted();
    if (turn.status === "done" && turn.result) {
      brainstormIdeas(turn.result).forEach((idea, i) => titles.current.set(turnId + ":" + i, idea.title));
    }
    return turn;
  }

  async function finish(request: RequestData, signal: AbortSignal, recordId: string, turnId: string, current?: Turn) {
    while (!signal.aborted) {
      const next = current ?? await fetchTurn(request, signal, recordId, turnId, true);
      current = undefined;
      setTurn(next);
      if (next.status !== "running") return next;
      await new Promise(resolve => setTimeout(resolve, 2200));
    }
  }

  // Fetch only the titles needed for the next prompt. Never trust text from browser storage.
  async function loadReactions(request: RequestData, signal: AbortSignal, current: BrainstormSession) {
    const missing = current.reactions.slice(-recentLimit).filter(item => !titles.current.has(item.id));
    for (const id of new Set(missing.map(item => item.id.split(":")[0]))) {
      try { await fetchTurn(request, signal, current.recordId, id); }
      catch (error) {
        if (!(error instanceof Unavailable)) throw error;
        // A removed or outdated round cannot contribute text. Keep its identifier so it can be forgotten.
      }
    }
  }

  function run(message: string, videoBrief: VideoBriefCommand, web: boolean, reaction: Reaction | undefined,
    onComplete: (turnId: string) => void) {
    if (!ready || retry || active.current || (session && !turn)) return;
    const turnId = crypto.randomUUID();
    const current: BrainstormSession = session ? { ...session } : { recordId: crypto.randomUUID(), turnIds: [], marked: [], reactions: [] };
    if (reaction) {
      current.reactions = changeReaction(current.reactions, reaction);
      keep(current);
    }
    let body: object | undefined;
    let attempted = false;
    let admitted = false;
    return perform(async (request, signal) => {
      if (!body) {
        await loadReactions(request, signal, current);
        body = { action: "send", message: withRecentReactions(message, current.reactions, titles.current),
          videoBrief: { ...videoBrief, brainstormRound: true }, turnId, recordId: current.recordId, version: session ? 1 : 0,
          sourceId: session ? null : source.id, sourceVersion: session ? null : source.version,
          researchScope: web ? "internal_and_web" : "internal", ...studioTextConsent("subscription", true) };
      }
      let recovered: Turn | undefined;
      if (!admitted) {
        // A lost response can hide a successful draft creation. Check the original ID before replaying.
        if (attempted) {
          try { recovered = await fetchTurn(request, signal, current.recordId, turnId); }
          catch (error) { if (!(error instanceof Unavailable && error.status === 404)) throw error; }
        }
        if (!recovered) {
          attempted = true;
          const sent = await request<{ turnId: string; recordId: string }>(api, body);
          if (sent.turnId !== turnId || sent.recordId !== current.recordId) throw Error();
        }
        signal.throwIfAborted();
        admitted = true;
        keep({ ...current, turnIds: [...current.turnIds, turnId] });
        setTurn(undefined);
        if (!session) window.dispatchEvent(new CustomEvent("studio:source-draft-created", { detail: { sourceId: source.id } }));
      }
      const result = await finish(request, signal, current.recordId, turnId, recovered);
      if (!signal.aborted && result?.status === "done") onComplete(turnId);
    });
  }
  function read(turnId: string) {
    if (!session?.turnIds.includes(turnId) || active.current || retry) return;
    setTurn(undefined);
    return perform(async (request, signal) => {
      const next = await fetchTurn(request, signal, session.recordId, turnId);
      await loadReactions(request, signal, session);
      await finish(request, signal, session.recordId, turnId, next);
    });
  }
  function choose(idea?: number) {
    if (!session || turn?.status !== "done" || retry) return;
    void perform(async (request, signal) => {
      const data = await request<{ recordId: string }>("/studio/assistant/brief/api", { recordId: session.recordId, turnId: turn.id, idea });
      if (data.recordId !== session.recordId) throw Error();
      signal.throwIfAborted();
      window.location.assign("/studio/content/" + session.recordId + "?mode=script&brief=open");
    });
  }
  return { tenant, session, turn, ready, busy, error, notice, retry, read, run, choose, titles: titles.current,
    reset() { keep(null); titles.current.clear(); setTurn(undefined); setRetry(null); setError(""); },
    forget(id: string) {
      if (session && !active.current && !retry) keep({ ...session, reactions: session.reactions.filter(item => item.id !== id) });
    },
    toggle(id: string) {
      if (session && !active.current && !retry) keep({ ...session, marked: session.marked.includes(id) ? session.marked.filter(k => k !== id) : [...session.marked, id] });
    },
  };
}
