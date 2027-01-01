"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { failedReleaseHead, unconfirmedReleaseHead } from "@/lib/build/chat-task";
import {rootHeader} from "@/lib/build/thread-identity";
import { reopenHeader, settlementDetailHeader, settlementHeader, fullRequestHeader, taskAccessHeader, needsProduct, selectionMessage, scopeReviewHeader, linkedCommitsHeader, releaseGapsHeader, pushPublicationHeader, handoffReviewHeader, inclusionHeader, reviewedEditHeader, analysisStatusHeader, freshnessHeader, activityHeader, relatedWorkHeader, releaseReadHeader, chatRunWindow, chatSnapshot, chooseProductHeader, chooseProductConflict, scopeBeforePlanning, existingTask, taskWording, type ExistingTask, type ChatRequest, type ChatSnapshot } from "@/lib/build/owner-chat-api";
import { useCommittedCallback } from "./use-committed-callback";
import { useBuildRequests } from "./access-boundary";

type Thread = NonNullable<ChatSnapshot["thread"]>;
export type ChatSummary = ChatSnapshot["threads"][number];
export type ChatTurn = Thread["turns"][number];
type Send = Extract<ChatRequest, { action: "send" }>;
type ReceiptCheck = { input: Send; saved: (threadId: string, summary?: ChatSummary) => void; conflict: boolean };

const requestTimeout = 12_000;
const pollInterval = 3_000;
// An unclaimed turn expires on the server after two minutes. Once claimed,
// each new run has its own deadline. A heartbeat must never extend it.
function watchTurn(id: string, turn: ChatTurn) {
  const queued = turn.status === "queued";
  const windowMs = queued ? 120_000 : chatRunWindow(!!turn.workflow);
  return { id, turn: turn.id, queued, until: Date.now() + windowMs + pollInterval };
}

export function isOngoing(turn?: ChatTurn) {
  return turn?.status === "queued" || turn?.status === "sending";
}

function sameQuestion(first: Send, second: Send) {
  return first.defaultsVersion === second.defaultsVersion &&
    JSON.stringify(first.chooseProduct) === JSON.stringify(second.chooseProduct) &&
    first.fromFiling === second.fromFiling && JSON.stringify(first.fromChat) === JSON.stringify(second.fromChat) &&
    (!first.previous || first.threadId === second.threadId) && JSON.stringify(first.task) === JSON.stringify(second.task) &&
    first.previous === second.previous && first.question === second.question && first.app === second.app &&
    first.model === second.model && first.product?.id === second.product?.id && first.product?.revision === second.product?.revision;
}

function publicationHead(thread: Thread) {
  const turn = thread.turns.at(-1);
  if (turn?.workflow?.stage !== "ship") return;
  return turn.status === "answered" && turn.workflow.result?.ok
    ? turn.workflow.head : unconfirmedReleaseHead(thread.turns) ?? failedReleaseHead(thread.turns);
}

class ProductChoiceRequired extends Error {}
class ChatStatus extends Error {
  constructor(readonly status: number, readonly existing?: ExistingTask) {
    super(`Unexpected Ask AI status ${status}`);
  }
}

type ReleaseView = "task" | "all" | ChatSummary["app"];
const publicationInterval = 60_000;
const publicationWindow = 45 * publicationInterval;

export function useOwnerChatSession(displayed?: string, releaseView?: ReleaseView, workVisible = false) {
  const [followMessage, setFollowMessage] = useState("");
  const [interrupted, setInterrupted] = useState<string>();
  const { denyAccess, isDenied } = useBuildRequests();
  const [snapshot, setSnapshot] = useState<ChatSnapshot>();
  const [defaults, setDefaults]=useState<ChatSnapshot["preferences"]>();
  const [availability, setAvailability] = useState<"checking" | "ready" | "disabled" | "error">("checking");
  const [threads, setThreads] = useState<Record<string, (Thread & {summary?:ChatSummary}) | null>>({});
  const [watch, setWatch] = useState<ReturnType<typeof watchTurn>>();
  const [busy, setBusy] = useState<{ action: ChatRequest["action"]; threadId?: string }>();
  const [failedFiling, setFailedFiling] = useState<string>();
  const [recovery, setRecovery] = useState<ReceiptCheck>();
  const [needsChoice, setNeedsChoice] = useState<Pick<Send, "question" | "app">>();
  const [duplicate, setDuplicate] = useState<{ input: Send; existing: ExistingTask }>();
  const [notice, setNotice] = useState("");
  const lifetime = useRef<AbortController | null>(null);
  const running = useRef<{ action: ChatRequest["action"] | "poll"; controller: AbortController } | null>(null);
  const unsaved = useRef<Send | null>(null);

  const request = useCallback(async (input: ChatRequest, signal: AbortSignal, activityCheck = false) => {
    const started = performance.now();
    const deadline = new AbortController();
    const timeout = window.setTimeout(() => deadline.abort(), requestTimeout);
    try {
      const response = await fetch("/api/build/owner-chat", {
        method: "POST", cache: "no-store", mode: "same-origin", redirect: "error",
        headers: { "content-type": "application/json", [rootHeader]:"v2", [releaseReadHeader]:"v3", [chooseProductHeader]:"v1", [taskAccessHeader]:"v1", [settlementHeader]:"v1", [settlementDetailHeader]:"v1", [reopenHeader]:"v1", [fullRequestHeader]:"v1", [scopeReviewHeader]:"v1", [inclusionHeader]:"v1", [pushPublicationHeader]:"v1", [handoffReviewHeader]:"v1", [reviewedEditHeader]:"v1", [releaseGapsHeader]:"v1", [linkedCommitsHeader]:"v1", [relatedWorkHeader]:"v2", [analysisStatusHeader]:"v1", [freshnessHeader]:"v1", [activityHeader]:activityCheck ? "check-v1" : "v1" },
        body: JSON.stringify(input),
        signal: AbortSignal.any([signal, deadline.signal]),
      });
      if (response.status === 401 || response.status === 403) denyAccess();
      if (isDenied()) throw new Error("DearBuild access denied");
      if (response.status === 409 && input.action === "send" && !input.previous && input.task?.stage === "plan") {
        const body = await response.json().catch(() => null);
        signal.throwIfAborted();
        deadline.signal.throwIfAborted();
        if (isDenied()) throw new Error("DearBuild access denied");
        const choice = chooseProductConflict.safeParse(body).data;
        if (choice && scopeBeforePlanning(input) && choice.attempt === input.turnId &&
            choice.threadId === input.threadId && choice.app === input.app) throw new ProductChoiceRequired();
        const existing = existingTask.safeParse(body).data;
        if (existing && existing.attempt === input.turnId && existing.threadId !== input.threadId &&
            existing.firstTurn !== input.turnId && existing.app === input.app &&
            existing.product?.id === input.product?.id && existing.product?.revision === input.product?.revision)
          throw new ChatStatus(409, existing);
      }
      if (response.status !== 200) throw new ChatStatus(response.status);
      const data = chatSnapshot.parse(await response.json());
      if(data.relayRemainingMs!==undefined)
        data.relayRemainingMs=Math.max(0, data.relayRemainingMs - Math.ceil(performance.now()-started));
      signal.throwIfAborted();
      deadline.signal.throwIfAborted();
      if (isDenied()) throw new Error("DearBuild access denied");
      if ((input.action === "browse") !== !!data.page || (input.action === "changes") !== !!data.history ||
          (input.action === "changes" && (data.history?.app !== input.app || data.history.index !== input.index ||
            data.history.product?.id !== input.product?.id || data.history.product?.revision !== input.product?.revision ||
            (input.version && data.history.version !== input.version))) ||
          (data.thread && (!("threadId" in input) || data.thread.id !== input.threadId))) {
        throw new Error("Unexpected Ask AI conversation");
      }
      return data;
    } finally {
      window.clearTimeout(timeout);
    }
  }, [denyAccess, isDenied]);

  const apply = useCallback((data: ChatSnapshot, id?: string, workRead=false) => {
    const summary = id ? data.threads.find(t=>t.id===id) : undefined;
    if (data.preferences) setDefaults(data.preferences);
    // An authorized pending read intentionally omits the release graph.
    // Keep the last publication status for unchanged handoffs while the
    // Mac works on another task. Never carry a missing summary forward.
    setSnapshot(previous => {
      // A Work history read can lag the list. Keep the newer row and
      // withhold controls on the older detail until the owner refreshes.
      if (workRead && summary && previous?.threads.some(t=>t.id===id && t.updated>summary.updated)) return previous;
      if (!data.routes || data.changes || !previous?.changes) return data;
      const detail = data.thread;
      const pending = detail
        ? isOngoing(detail.turns.at(-1)) && previous.threads.some(t => t.id === detail.id)
        : data.threads.some(t => t.pending && previous.threads.some(p => p.id === t.id && p.app === t.app));
      if (!pending) return data;
      const threads = data.threads.map(row => {
        if (!row.task?.awaitingPublication) return row;
        const prior = previous.threads.find(t => t.id === row.id && t.updated === row.updated && t.app === row.app);
        return prior?.task && (prior.task.awaitingPublication || prior.task.state === "done")
          ? {...row,task:prior.task} : row;
      });
      return {...data,threads,changes:previous.changes,releaseHistoryPartial:previous.releaseHistoryPartial,
        releaseGaps:previous.releaseGaps};
    });
    setAvailability("ready");
    if (id) {
      setInterrupted(current => current === id ? undefined : current);
      setThreads(current => ({ ...current, [id]: data.thread && {...data.thread,summary} }));
    }
  }, []);

  const disabled = useCallback((error: unknown) => {
    if (!(error instanceof ChatStatus) || error.status !== 404) return false;
    setAvailability("disabled");
    setDuplicate(undefined);
    setNeedsChoice(undefined);
    setSnapshot(undefined);
    setDefaults(undefined);
    setThreads({});
    setWatch(undefined);
    setInterrupted(undefined);
    return true;
  }, []);

  // Give explicit actions priority over a background read.
  const run = useCallback(async (
    action: ChatRequest["action"] | "poll", task: (signal: AbortSignal) => Promise<void>, threadId?: string,
  ) => {
    const session = lifetime.current;
    if (!session || isDenied()) return;
    if (running.current) {
      if (running.current.action !== "poll" || action === "poll") return;
      running.current.controller.abort();
    }
    const operation = { action, controller: new AbortController() };
    running.current = operation;
    if (action !== "poll") setBusy({ action, threadId });
    try {
      await task(AbortSignal.any([session.signal, operation.controller.signal]));
    } finally {
      if (running.current === operation) {
        running.current = null;
        if (action !== "poll") setBusy(undefined);
      }
    }
  }, [isDenied]);

  const refresh = useCallback(() => run("list", async signal => {
    setNotice("");
    try {
      apply(await request({ action: "list", preferences:true }, signal));
    } catch (error) {
      if (signal.aborted || isDenied() || disabled(error)) return;
      setAvailability("error");
    }
  }), [apply, disabled, isDenied, request, run]);

  useEffect(() => {
    lifetime.current = new AbortController();
    void refresh();
    return () => {
      lifetime.current?.abort();
      lifetime.current = null;
      running.current = null;
    };
  }, [refresh]);

  // Resume with an authorized read. Returning to the phone must never replay
  // a send, approval or answer. Explicit actions always take priority.
  const resume = useCommittedCallback(() => {
    if (document.hidden || running.current || recovery || availability === "disabled") return;
    const id = displayed ?? watch?.id;
    if (id) void read(id);
    else void refresh();
  });
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => { if (event.persisted) resume(); };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", restored);
    window.addEventListener("online", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", restored);
      window.removeEventListener("online", resume);
    };
  }, [resume]);

  // The Mac can disappear while an idle tab stays visible. Expire the
  // reported capabilities in place even when a refresh is still pending.
  useEffect(()=>{
    if(!snapshot?.online) return;
    const expire=()=>setSnapshot(current=>current!==snapshot ? current : {
      ...current,online:false,relayRemainingMs:0,newTaskAccess:undefined,directOnly:undefined,relayIssue:undefined,
      models:[],routes:current.routes ? [] : undefined,
    });
    const timer=window.setTimeout(expire,snapshot.relayRemainingMs ?? 45000);
    window.addEventListener("offline",expire);
    return ()=>{window.clearTimeout(timer);window.removeEventListener("offline",expire);};
  },[snapshot]);

  // Work scans every minute, but the Mac heartbeat lasts at most 45 seconds.
  // Remember a previous connection across navigation. A saved-only session
  // that never received a heartbeat still waits for an explicit check.
  const sawHeartbeat = useRef(false);

  // Reopening Home does not start a detail watch. Follow the saved turn
  // through a missed heartbeat until the server resolves or expires it.
  // A list check must not block a tap, replace settings or repeat a send.
  useEffect(() => {
    if (!snapshot?.routes) sawHeartbeat.current = false;
    else if (snapshot.relayRemainingMs !== undefined) sawHeartbeat.current = true;
    if (!snapshot || watch || recovery || availability !== "ready") return;
    const followMac = workVisible && sawHeartbeat.current;
    const active = snapshot.relayIssue === "analysis" || snapshot.busy || snapshot.threads.some(t => t.pending === "active");
    const delayed = snapshot.threads.some(t => t.pending === "delayed" ||
      (t.task?.state === "running" && !t.task.awaitingPublication));
    // A locally expired display must not start a second publication poll.
    const checkRelay = !snapshot.online && snapshot.relayRemainingMs!==0 && snapshot.thread?.turns.at(-1)?.status === "answered";
    if (!active && !delayed && !checkRelay && !followMac) return;
    const interval = active || checkRelay ? 12_000 : 30_000;
    // Leave time for the request, without spinning on a nearly stale heartbeat.
    const delay = followMac && snapshot.relayRemainingMs
      ? Math.min(interval, Math.max(5_000, snapshot.relayRemainingMs - requestTimeout))
      : interval;
    const controller = new AbortController();
    let failures = 0;
    let timer: number;
    const tick = async () => {
      let settled = false;
      if (!document.hidden) await run("poll", async signal => {
        const combined = AbortSignal.any([controller.signal, signal]);
        try {
          const data = await request({ action: "list" }, combined, true);
          if (combined.aborted) return;
          settled = true;
          apply(data);
        } catch (error) {
          if (combined.aborted || isDenied() || disabled(error)) return;
          if ((error instanceof ChatStatus && error.status < 500) || ++failures >= 3) {
            settled = true;
            setAvailability("error");
          }
        }
      });
      if (!settled && !controller.signal.aborted) timer = window.setTimeout(tick, interval * 2 ** failures);
    };
    timer = window.setTimeout(tick, delay);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [snapshot, workVisible, watch, recovery, availability, run, request, apply, disabled, isDenied]);

  function watchAnswer(id: string, thread: ChatSnapshot["thread"]) {
    const latest=thread?.turns.at(-1);
    if (latest && isOngoing(latest)) setWatch(watchTurn(id,latest));
    else setWatch(current => current?.id === id ? undefined : current);
  }

  function read(id: string, resolved?:(chat?:ChatSummary)=>void, work?:{app:ChatSummary["app"];signal:AbortSignal}) {
    return run("read", async active => {
      const signal=work ? AbortSignal.any([active,work.signal]) : active;
      setNotice("");
      try {
        const data = await request({ action: "read", threadId: id }, signal);
        const chat=data.thread?.id===id?data.threads.find(t=>t.id===id):undefined;
        if (work && (chat?.app!==work.app || !chat.task || !data.thread?.turns.at(-1)?.workflow))
          throw Error("Unexpected Work task");
        apply(data, id, !!work);
        watchAnswer(id, data.thread);
        resolved?.(chat);
        if (!data.thread) setNotice("This conversation is unavailable.");
      } catch (error) {
        if (signal.aborted || isDenied() || disabled(error)) return;
        setInterrupted(id);
        if (error instanceof ChatStatus && error.status === 409) {
          setWatch(current => current?.id === id ? undefined : current);
          setThreads(current => ({ ...current, [id]: null }));
        }
        resolved?.();
        if (!work) setNotice("Couldn’t open this conversation. Check it again.");
      }
    }, id);
  }

  function saveDefaults(input:Extract<ChatRequest,{action:"save-preferences"}>) {
    return run(input.action, async signal=>{
      setNotice("");
      try {
        const data=await request(input,signal);
        if (!data.preferences?.settings || data.preferences.version===input.version ||
            JSON.stringify(data.preferences.settings)!==JSON.stringify(input.settings)) throw Error();
        apply(data);
      } catch (error) {
        if (signal.aborted || isDenied() || disabled(error)) return;
        // A competing save or lost reply requires a read, never an automatic write.
        try {
          const data=await request({action:"list",preferences:true},signal);
          apply(data);
          if (JSON.stringify(data.preferences?.settings)===JSON.stringify(input.settings)) return;
          setNotice("Could not save these defaults. Check your saved settings before trying again.");
        } catch (readError) {
          if (signal.aborted || isDenied() || disabled(readError)) return;
          setNotice("Could not confirm your settings. Check the connection before trying again.");
        }
      }
    });
  }

  function answer(threadId:string, turnId:string, ref:string, answers:Extract<ChatRequest,{action:"answer-question"}>["answers"]) {
    return run("answer-question", async signal => {
      setNotice("");
      try {
        const data = await request({action:"answer-question", threadId, turnId, ref, answers},signal);
        apply(data,threadId);
        watchAnswer(threadId,data.thread);
      } catch (error) {
        if (signal.aborted || isDenied() || disabled(error)) return;
        // A lost response can follow a committed answer. Read before
        // making another action available. Never retry the answer here.
        try {
          const data = await request({action:"read", threadId},signal);
          apply(data,threadId);
          watchAnswer(threadId,data.thread);
          const latest = data.thread?.turns.at(-1);
          const inquiry = latest?.workflow?.inquiry ?? latest?.askInput?.inquiry;
          if (inquiry?.ref!==ref || inquiry.status==="open")
            setNotice("The conversation changed or your answer was not confirmed. Check the latest question.");
        } catch (readError) {
          if (signal.aborted || isDenied() || disabled(readError)) return;
          setThreads(current=>({...current,[threadId]:null}));
          setNotice("Couldn’t confirm your answer. Check the conversation before answering again.");
        }
      }
    },threadId);
  }

  function pause(threadId: string, turnId: string, action: "pause" | "cancel" | "interrupt" = "pause") {
    return run(action, async signal => {
      setNotice("");
      try {
        const data = await request({ action, threadId, turnId }, signal);
        apply(data, threadId);
        watchAnswer(threadId, data.thread);
      } catch (error) {
        if (signal.aborted || isDenied() || disabled(error)) return;
        if (action==="interrupt") {
          // A lost response never authorizes another interrupt.
          try {
            const data=await request({action:"read",threadId},signal);
            apply(data,threadId);
            watchAnswer(threadId,data.thread);
            const state=data.thread?.turns.at(-1)?.workflow?.interrupt;
            if(state && state!=="available") return;
          } catch {
            if(signal.aborted || isDenied()) return;
          }
          return setNotice("Stop unconfirmed. Check the latest task status before trying again.");
        }
        setNotice(action === "cancel" ? "Couldn’t confirm cancellation. Check whether the Mac already started this step."
          : "Couldn’t confirm the pause. Refresh this task to see which step is active.");
      }
    }, threadId);
  }

  function decline(threadId: string, turnId: string, head: string) {
    return endTask({action:"decline",threadId,turnId,head});
  }

  function closeRequest(threadId:string, turnId:string, head:string|null) {
    return endTask({action:"close-request",threadId,turnId,head});
  }

  function settleTask(threadId:string,turnId:string,action:"settle-task"|"reopen-thread"="settle-task") {
    return run(action,async signal=>{
      setNotice("");
      try {
        const data=await request({action,threadId,turnId},signal);
        const status=action==="reopen-thread"?data.thread?.reopen:data.thread?.settlement;
        if(data.thread?.id!==threadId || data.thread.turns.at(-1)?.id!==turnId || status!=="pending")
          throw Error("Missing settlement receipt");
        apply(data,threadId);
      } catch(error) {
        if(signal.aborted || isDenied() || disabled(error)) return;
        setInterrupted(threadId);
        setNotice("Could not confirm the T3 request. Refresh the task to check. Your task result stays saved.");
      }
    },threadId);
  }

  function finishLocal(threadId:string, turnId:string, head:string) {
    return endTask({action:"finish-local",threadId,turnId,head});
  }

  function finishBranch(threadId:string, turnId:string, head:string) {
    return endTask({action:"finish-branch",threadId,turnId,head});
  }

  function closeFailed(threadId:string, turnId:string, head:string, stage:"implement"|"verify") {
    return endTask({action:"close-failed",threadId,turnId,head,stage});
  }

  function endTask(input:Extract<ChatRequest,{action:"decline"|"close-request"|"finish-local"|"finish-branch"|"close-failed"}>) {
    const {action,threadId,turnId,head} = input;
    return run(action, async signal => {
      setNotice("");
      const confirmed = (data:ChatSnapshot) => {
        const latest=data.thread?.turns.at(-1);
        const stage = action==="close-failed" ? input.stage : action==="finish-branch" ? "push" : action==="finish-local" ? "verify" : "plan";
        return latest?.id === turnId && latest.workflow?.stage === stage &&
          (action!=="finish-branch" || latest.workflow.result?.ok===true) &&
          (action!=="close-failed" || latest.workflow.result?.ok===false) &&
          (head === null ? latest.status==="blocked" && latest.workflow.cancelled :
            latest.status==="answered" && latest.workflow.head === head && latest.workflow.declined);
      };
      try {
        const data = await request(input, signal);
        if (!confirmed(data)) throw new Error("Missing task receipt");
        apply(data, threadId);
      } catch (error) {
        if (signal.aborted || isDenied() || disabled(error)) return;
        // A competing approval can win the lock. Read the result without repeating the action.
        try {
          const current = await request({action:"read", threadId}, signal);
          if (!current.thread) throw new Error("Missing conversation");
          apply(current, threadId);
          watchAnswer(threadId, current.thread);
          if (confirmed(current)) return;
          if (current.thread.turns.at(-1)?.id !== turnId)
            return setNotice(action!=="decline" ? "This task already advanced. Check the latest step." :
              "This task already advanced. A decline cannot stop a later step.");
        } catch (readError) {
          if (signal.aborted || isDenied() || disabled(readError)) return;
          setInterrupted(threadId);
        }
        setNotice(action!=="decline" ? "Couldn’t confirm closure. Check the latest task status." :
          "Couldn’t confirm the decline. Check the latest plan before continuing.");
      }
    }, threadId);
  }

  async function checkReceipt(attempt: ReceiptCheck, signal: AbortSignal) {
    const { input, saved, conflict } = attempt;
    try {
      let data: ChatSnapshot;
      try {
        data = await request({ action: "read", threadId: input.threadId }, signal);
        if (input.previous && !data.thread) throw new Error("Missing conversation");
        apply(data, input.threadId);
      } catch (error) {
        // The pilot returns 409 when a new thread is absent. Check the list
        // before clearing the pending receipt or permitting another explicit send.
        if (!(error instanceof ChatStatus) || error.status !== 409 || input.previous) throw error;
        const autonomous=input.task?.stage==="plan" && input.task.options.mode==="auto";
        data = await request(autonomous ? {action:"list",preferences:true} : {action:"list"}, signal);
        apply(data);
        if (data.threads.some(thread => thread.id === input.threadId)) throw error;
        if (autonomous && data.preferences && data.preferences.version !== input.defaultsVersion) {
          setRecovery(undefined);
          unsaved.current=null;
          setNotice("Saved defaults changed. Check the task mode and models before starting. Your draft is still here.");
          return;
        }
      }
      setRecovery(undefined);
      watchAnswer(input.threadId, data.thread);
      if (data.thread?.turns.some(turn => turn.id === input.turnId)) {
        unsaved.current = null;
        saved(input.threadId, data.threads.find(item=>item.id===input.threadId));
        return;
      }
      if (conflict && input.task?.stage === "ship" && data.thread?.publication?.head === input.task.head) {
        unsaved.current = null;
        setNotice("No new deployment request was sent. Check the release status below.");
        return;
      }
      unsaved.current = input;
      if (input.fromFiling) return setFailedFiling(input.fromFiling);
      if (input.previous && input.task) {
        const last = data.thread?.turns.at(-1);
        if (last && last.id !== input.previous) {
          unsaved.current = null;
          return setNotice("This task already changed. Showing the latest step. No additional step was sent.");
        }
        if (conflict && input.task.stage==="plan" && input.task.savedModelsVersion) {
          const current=await request({action:"list",preferences:true},signal);
          apply(current);
          if (current.preferences?.version!==input.task.savedModelsVersion) {
            unsaved.current=null;
            return setNotice("Saved models changed. Review the current preferences before replanning. Your request was not sent.");
          }
        }
        if (conflict && input.chooseProduct) {
          unsaved.current = null;
          return setNotice("No new plan started. Refresh Product and check for an existing task with the same request.");
        }
        if (conflict && (data.thread?.productOutdated || last?.workflow?.guidanceChanged)) {
          unsaved.current = null;
          return setNotice("This step did not start. Check what changed below.");
        }
        return setNotice(conflict ? "This step did not start. Check the latest task details before continuing."
          : "The latest check did not find this step. Check the current plan before trying again.");
      }
      setNotice(conflict
        ? "The conversation or product changed. Review the current details before sending again."
        : "The latest check did not find your question. Your draft is still available.");
    } catch (error) {
      if (signal.aborted || isDenied()) return;
      disabled(error);
      setRecovery(attempt);
    }
  }

  function send(input: Send, saved: ReceiptCheck["saved"]) {
    if (recovery) return;
    return run("send", async signal => {
      setNotice("");
      setDuplicate(undefined);
      setNeedsChoice(undefined);
      const previousAttempt = unsaved.current;
      const command = previousAttempt && sameQuestion(previousAttempt, input) ? previousAttempt : input;
      try {
        const data = await request(command, signal);
        if (!data.thread?.turns.some(turn => turn.id === command.turnId)) throw new Error("Missing Ask AI receipt");
        apply(data, command.threadId);
        watchAnswer(command.threadId, data.thread);
        unsaved.current = null;
        saved(command.threadId, data.threads.find(item=>item.id===command.threadId));
      } catch (error) {
        if (signal.aborted || isDenied() || disabled(error)) return;
        if (error instanceof ProductChoiceRequired) {
          unsaved.current = null;
          setNeedsChoice({ question: command.question, app: command.app });
          return;
        }
        if (error instanceof ChatStatus && error.existing) {
          unsaved.current = null;
          setDuplicate({ input: command, existing: error.existing });
          return;
        }
        await checkReceipt({ input: command, saved, conflict: error instanceof ChatStatus && error.status === 409 }, signal);
      }
    }, input.previous ? input.threadId : undefined);
  }

  // The conflict contains a reference only. Reauthorize and read the actual
  // plan before moving the owner away from their unsent request.
  function openExisting(open: (summary: ChatSummary) => void) {
    if (!duplicate) return;
    const { input, existing } = duplicate;
    const { threadId } = existing;
    return run("read", async signal => {
      setNotice("");
      try {
        const data = await request({ action: "read", threadId }, signal);
        const summary = data.threads.find(item => item.id === threadId);
        const first = data.thread?.turns[0];
        // An unlinked request may have been clarified on a second device.
        // Require the original turn and a later explicit selection in this task.
        const clarified = !input.product && summary?.productId && summary.productRevision &&
          first?.workflow?.guidance?.match !== "explicit" && data.thread?.turns.some((turn,i,turns) =>
            i > 0 && needsProduct(turns[i-1].workflow) && turn.question.startsWith(selectionMessage) &&
            turn.workflow?.stage === "plan" && turn.workflow.revising && turn.workflow.guidance?.match === "explicit" &&
            (!turn.guidance || (turn.guidance.id === summary.productId && turn.guidance.app === summary.app &&
              turn.guidance.revision === summary.productRevision && turn.guidance.match === "explicit")));
        if (!summary || summary.app !== input.app || !clarified && (summary.productId !== (input.product?.id ?? null) ||
            summary.productRevision !== input.product?.revision) || !first || first.id !== existing.firstTurn ||
            first.workflow?.stage !== "plan" || first.workflow.options.mode !== existing.mode ||
            taskWording(first.question) !== taskWording(input.question)) throw new ChatStatus(409);
        apply(data, threadId);
        watchAnswer(threadId, data.thread);
        setDuplicate(undefined);
        open(summary);
      } catch (error) {
        if (signal.aborted || isDenied() || disabled(error)) return;
        setNotice("Couldn’t verify the original task. Check Chats before submitting again.");
      }
    }, threadId);
  }

  function checkSend() {
    if (!recovery) return;
    return run("read", signal => checkReceipt(recovery, signal), recovery.input.threadId);
  }

  useEffect(() => {
    if (!watch) return;
    const { id, until } = watch;
    let timer: number;
    let stopped = false;
    let failures = 0;
    const stop = () => {
      stopped = true;
      setWatch(current => current === watch ? undefined : current);
    };
    const tick = async () => {
      if (Date.now() >= until) {
        setInterrupted(id);
        return stop();
      }
      if (document.hidden) {
        timer = window.setTimeout(tick, 12_000);
        return;
      }
      await run("poll", async signal => {
        try {
          const data = await request({ action: "read", threadId: id }, signal);
          if (stopped) return;
          failures = 0;
          apply(data, id);
          const latest=data.thread?.turns.at(-1);
          if (!latest || !isOngoing(latest)) stop();
          else if (latest.id!==watch.turn || (watch.queued && latest.status==="sending")) {
            const next=watchTurn(id,latest);
            stopped=true;
            setWatch(current=>current===watch ? next : current);
          }
        } catch (error) {
          if (signal.aborted || stopped || isDenied() || disabled(error)) return;
          setInterrupted(id);
          if (error instanceof ChatStatus && error.status === 409)
            setThreads(current => ({...current, [id]:null}));
          if ((error instanceof ChatStatus && error.status < 500) || ++failures > 3) stop();
        }
      });
      if (!stopped) timer = window.setTimeout(tick, pollInterval * 2 ** failures);
    };
    timer = window.setTimeout(tick, pollInterval);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [apply, disabled, isDenied, request, run, watch]);

  // A handoff can lose its reply. Publication is independent of delivery.
  // Follow only the displayed task or the visible Home or Work feed.
  // Never reuse a send, renewal, approval or deployment command.
  const detail = displayed ? threads[displayed] : undefined;
  const last = detail?.turns.at(-1);
  // Check only the receipt on screen. Never repeat the owner's request.
  const checkingThread = !watch && !recovery && (releaseView==="task" || workVisible) && availability==="ready" &&
    (detail?.reopen==="pending" || detail?.settlement==="pending") ? detail.id : undefined;
  const checkingTurn = checkingThread && last?.id;
  useEffect(()=>{
    if(!checkingThread || !checkingTurn) return;
    const controller=new AbortController();
    const until=Date.now()+130_000;
    let timer:number;
    let failures=0;
    async function tick(id:string) {
      if(controller.signal.aborted || Date.now()>until) return;
      if(!document.hidden) await run("poll",async signal=>{
        const combined=AbortSignal.any([controller.signal,signal]);
        try {
          const data=await request({action:"read",threadId:id},combined);
          if(combined.aborted) return;
          if(data.thread?.turns.at(-1)?.id!==checkingTurn) {
            setInterrupted(id);
            controller.abort();
            return;
          }
          failures=0;
          apply(data,id);
        } catch(error) {
          if(combined.aborted || isDenied() || disabled(error)) return;
          if((error instanceof ChatStatus && error.status<500) || ++failures>=3) {
            setInterrupted(id);
            controller.abort();
          }
        }
      });
      if(!controller.signal.aborted) timer=window.setTimeout(()=>void tick(id),6000);
    }
    timer=window.setTimeout(()=>void tick(checkingThread),6000);
    return ()=>{controller.abort();window.clearTimeout(timer);};
  },[checkingThread,checkingTurn,apply,disabled,isDenied,request,run]);
  const head = detail && !detail.publication ? publicationHead(detail) : undefined;
  const target = (releaseView === "task" || workVisible) && detail && last && head
    ? {thread:detail.id, turn:last.id, head, status:last.status} : undefined;
  const requested = releaseView && releaseView !== "task" && snapshot?.changes?.find(change =>
    change.state === "requested" && change.thread && (releaseView === "all" || change.app === releaseView));
  // An older request can be outside the latest 24 changes.
  const awaiting = releaseView && releaseView !== "task" && snapshot?.threads.find(t =>
    t.task?.awaitingPublication && (releaseView === "all" || t.app === releaseView));
  const follow = !watch && !recovery && availability === "ready" && snapshot?.routes ?
    target ? target.thread + "/" + target.turn : requested ? releaseView + "/" + requested.thread + "/" + requested.revision :
      awaiting ? releaseView + "/" + awaiting.id : undefined
    : undefined;
  const followThread = target?.thread, followTurn = target?.turn, followHead = target?.head, followStatus = target?.status;
  useEffect(() => {
    setFollowMessage("");
    if (!follow) return;
    let timer: number;
    let failures = 0;
    const until = Date.now() + publicationWindow;
    const controller = new AbortController();
    const tick = async () => {
      if (Date.now() >= until) {
        setFollowMessage("Automatic checks ended. Refresh to check publication again.");
        return;
      }
      let stop = false;
      if (!document.hidden) await run("poll", async signal => {
        const combined = AbortSignal.any([signal,controller.signal]);
        try {
          const data = await request(followThread ? {action:"read", threadId:followThread} : {action:"list"}, combined);
          if (combined.aborted) return;
          const turn = data.thread?.turns.at(-1);
          if (followThread && (!data.thread || !turn || turn.id !== followTurn || turn.status !== followStatus ||
              publicationHead(data.thread) !== followHead))
            throw new ChatStatus(409);
          if (!data.changes) throw new ChatStatus(409);
          failures = 0;
          setFollowMessage("");
          apply(data, followThread);
        } catch (error) {
          if (combined.aborted || isDenied() || disabled(error)) return;
          stop = (error instanceof ChatStatus && error.status < 500) || ++failures >= 3;
          setFollowMessage(stop ? "Automatic checks stopped. Refresh to check publication again." :
            "Couldn’t check publication. Checking again in a minute.");
        }
      });
      if (!controller.signal.aborted && !stop) timer = window.setTimeout(tick, publicationInterval);
    };
    timer = window.setTimeout(tick, publicationInterval);
    return () => { controller.abort(); window.clearTimeout(timer); };
  },[apply, disabled, follow, followHead, followStatus, followThread, followTurn, isDenied, request, run]);
  const releaseNotice = follow ? followMessage || "Checking for publication every minute while this view is open." : undefined;

  return { snapshot, request, failedFiling, interrupted, releaseNotice, defaults, saveDefaults, availability, threads, busy, recovery: !!recovery, notice,
    taskRecovery: !!recovery?.input.task,
    watching: watch?.id, refresh, read, send, decline, closeRequest, settleTask, finishLocal, finishBranch, closeFailed, pause, answer, checkSend, needsChoice, duplicate, openExisting };
}
