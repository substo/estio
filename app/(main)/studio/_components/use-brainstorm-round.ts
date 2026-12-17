"use client";
import { useEffect, useRef, useState } from "react";
import type { AgentTurnView } from "@/lib/studio/agent";
import type { VideoBriefCommand } from "@/lib/studio/video-creation-context";
import { studioTextConsent } from "@/lib/studio/text-provider";
import { useStudioTenantHeaders } from "./studio-tenant-context";

const api = "/studio/assistant/agent/api";
type RequestData = <T>(path: string, body?: object) => Promise<T>;
type Session = { recordId: string; turnIds: string[]; marked: string[] };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function restore(key?: string): Session | null {
  try {
    const saved = key && JSON.parse(localStorage.getItem(key) ?? "null");
    if (saved && uuid.test(saved.recordId) && Array.isArray(saved.turnIds) && saved.turnIds.length &&
      saved.turnIds.every((id: unknown) => typeof id === "string" && uuid.test(id)) && Array.isArray(saved.marked)
      && saved.marked.every((item: unknown) => typeof item === "string")) return saved;
  } catch { /* Optional local resume. */ }
  return null;
}

/** One explicit interaction admits one turn. Only that turn may advance. Persist IDs, never the source or replies. */
export function useBrainstormRound(source: { id: string; version: number }, key?: string) {
  const tenant = useStudioTenantHeaders()["X-Studio-Tenant"];
  const [session, setSession] = useState<Session | null>(null);
  const [turn, setTurn] = useState<AgentTurnView>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<(() => void) | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    setSession(restore(key));
    return () => { active.current?.abort(); active.current = null; };
  }, [key]);
  function keep(s: Session | null) {
    setSession(s);
    if (key) try { if (s) localStorage.setItem(key, JSON.stringify(s)); else localStorage.removeItem(key); } catch { /* Browser storage is optional. */ }
  }
  async function perform(task: (request: RequestData) => Promise<void>) {
    if (active.current) return;
    const controller = active.current = new AbortController();
    setBusy(true); setError(""); setRetry(null);
    let uncertain = true;
    try {
      await task(async (path, body) => {
        uncertain = true;
        const response = await fetch(path, { method: body ? "POST" : "GET", cache: "no-store",
          headers: { "X-Studio-Tenant": tenant, "Content-Type": "application/json" },
          body: body && JSON.stringify(body), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]) });
        const data = await response.json();
        if (controller.signal.aborted) throw Error();
        if (!response.ok) {
          uncertain = response.status >= 500;
          throw new Error(data.error || "Could not open this brainstorm.");
        }
        return data;
      });
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(uncertain ? "We lost contact. Retry to check the same request." : (e as Error).message);
      if (uncertain) setRetry(() => () => void perform(task));
    } finally {
      if (controller === active.current) { active.current = null; setBusy(false); }
    }
  }

  function run(message: string, videoBrief: VideoBriefCommand, web: boolean) {
    const turnId = crypto.randomUUID();
    const current = session ?? { recordId: crypto.randomUUID(), turnIds: [], marked: [] };
    const body = { action: "send", message, videoBrief, turnId, recordId: current.recordId, version: session ? 1 : 0,
      sourceId: session ? null : source.id, sourceVersion: session ? null : source.version,
      researchScope: web ? "internal_and_web" : "internal", ...studioTextConsent("subscription", true) };
    return perform(async request => {
      const sent = await request<{ turnId: string; recordId: string }>(api, body);
      if (sent.turnId !== turnId || sent.recordId !== current.recordId) throw Error();
      keep({ ...current, turnIds: [...current.turnIds, turnId] });
      await advance(request, turnId);
    });
  }
  async function advance(request: RequestData, turnId: string) {
    const controller = active.current;
    while (controller && !controller.signal.aborted) {
      const data = await request<{ turn: AgentTurnView }>(api, { action: "advance", turnId });
      if (data.turn.id !== turnId) throw Error();
      setTurn(data.turn);
      if (data.turn.status !== "running") return;
      await new Promise(resolve => setTimeout(resolve, 2200));
    }
  }
  function read(turnId: string) {
    return perform(async request => {
      const { turn } = await request<{ turn: AgentTurnView }>(api + "?turnId=" + encodeURIComponent(turnId));
      if (turn.id !== turnId) throw Error();
      setTurn(turn);
      if (turn.status === "running") await advance(request, turnId);
    });
  }
  function choose(idea?: number) {
    if (!session || !turn) return;
    void perform(async request => {
      const data = await request<{ recordId: string }>("/studio/assistant/brief/api", { recordId: session.recordId, turnId: turn.id, idea });
      if (data.recordId !== session.recordId) throw Error();
      window.location.assign("/studio/content/" + session.recordId + "?mode=script&brief=open");
    });
  }
  return { tenant, session, turn, busy, error, retry, read, run, choose,
    reset() { keep(null); setTurn(undefined); setRetry(null); setError(""); },
    toggle(id: string) {
      if (session) keep({ ...session, marked: session.marked.includes(id) ? session.marked.filter(k => k !== id) : [...session.marked, id] });
    },
  };
}
