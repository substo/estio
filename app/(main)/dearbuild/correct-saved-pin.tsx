"use client";

import { useMemo, useRef, useState, type RefObject } from "react";
import { FormButton } from "@/components/form";
import { isPlacementKey, libraryPlacementKeys } from "@/lib/build/library-pin-resolution";
import type { ReviewNoteDetail } from "@/lib/build/review-history-api";
import type { PinCommand, PinRow, PinWrite } from "@/lib/build/review-pin-api";
import { BuildRequestError, useBuildRequests } from "./access-boundary";
import { LocateSavedComment, type SavedPinCapability } from "./locate-saved-comment";
import { targetName } from "./original-review-target";

function label(target: PinRow["target"]) {
  return target ? targetName("element", target) : "Original selection";
}

export function CorrectSavedPin({original, capability, canRequest, cancelRef, feedback}: {
  feedback?: boolean;
  original: NonNullable<ReviewNoteDetail>;
  capability?: SavedPinCapability;
  canRequest: () => boolean;
  cancelRef: RefObject<(() => void) | null>;
}) {
  const { eventId } = original;
  const { pinCorrection } = useBuildRequests();
  const [history, setHistory] = useState<PinRow[]>();
  const [choice, choose] = useState("");
  const [retry, setRetry] = useState<PinWrite>();
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<"page" | "placement">();
  const [stale, setStale] = useState(false);
  const busy = useRef(false);
  const generation = useRef(0);
  const heading = useRef<HTMLParagraphElement>(null);
  const head = history?.[0];
  const last = history?.at(-1);
  const revision = head?.revision ?? 0;
  const target = head?.target ?? null;
  const correction = useMemo(() => ({
    revision, target,
    async check() {
      const attempt = generation.current;
      const current = (await pinCorrection({action:"read-pin", eventId})).history[0];
      if (attempt !== generation.current) return false;
      if ((current?.revision ?? 0) === revision && (current?.target ?? null) === target) return true;
      setStale(true);
      setMessage("The placement changed in another session. Refresh placement before locating this comment.");
      return false;
    },
  }), [pinCorrection, eventId, revision, target]);

  async function run(cmd: PinCommand) {
    if (busy.current || !canRequest()) return;
    busy.current = true;
    const older = cmd.action === "read-pin" && cmd.before !== undefined;
    if (!older) {
      generation.current++;
      cancelRef.current?.();
      heading.current?.focus({preventScroll:true});
    }
    setPending(older ? "page" : "placement");
    setMessage("");
    try {
      const result = await pinCorrection(cmd);
      if (!canRequest()) return;
      if (older) {
        setHistory([...(history ?? []), ...result.history]);
        return;
      }
      const top = result.history[0];
      if ((top?.revision ?? 0) < revision || (top?.revision === revision && top.target !== target))
        throw new Error("Inconsistent pin history");
      setHistory(result.history);
      setRetry(undefined);
      choose("");
      setStale(false);
      if (result.receipt) setMessage(result.receipt.revision === top?.revision ?
        "Placement saved." : "Earlier correction confirmed. A newer placement is current.");
    } catch (error) {
      const code = error instanceof BuildRequestError ? error.status : 0;
      if (older) setMessage("Couldn’t load older placements. Try again.");
      else {
        setStale(true);
        if (code === 409 || code === 429 || code === 404 || code === 400) {
          setRetry(undefined);
          setMessage(code === 409 ? "Placement changed. Check again before choosing a control." :
            code === 429 ? "This project reached its correction limit. Try again later." : "Placement unavailable.");
        } else if (cmd.action === "correct-pin") {
          setRetry(cmd);
          setMessage("Save unconfirmed. Retry the same correction or reopen the comment to check its history.");
        } else setMessage("Couldn’t check the placement. Try again.");
      }
    } finally {
      busy.current = false;
      setPending(undefined);
    }
  }

  return <section aria-label="Library placement" className="space-y-2 text-sm">
    <p ref={heading} tabIndex={-1} className="font-medium">Library placement</p>
    {!retry && <FormButton size="sm" disabled={!!pending} onClick={() => run({action:"read-pin",eventId})}>
      {history ? "Refresh placement" : "Check placement"}
    </FormButton>}
    {message && <p role="status">{message}</p>}
    {retry && <FormButton size="sm" disabled={!!pending} onClick={() => run(retry)}>Retry same correction</FormButton>}
    {history && !stale && <>
      <p>Last checked · {label(target)}{target && " · Owner-selected center"}</p>
      {feedback && target && !pending && !retry && <a className="inline-block py-2 text-form-accent underline"
        href={"/studio/library?dearbuild=feedback#locate-"+target} target="_blank" rel="noopener noreferrer">
        Locate corrected control in Library
      </a>}
      {capability && pending !== "placement" && <LocateSavedComment capability={capability} correction={correction}
        original={original} canRequest={canRequest} cancelRef={cancelRef} />}
      <label className="block">Reattach to a Library control
        <select className="block w-full min-w-0 rounded-lg bg-muted p-2" value={choice}
          disabled={!!pending} onChange={event => {choose(event.target.value); setMessage("");}}>
          <option value="">Choose a placement</option>
          {libraryPlacementKeys.map(key => <option key={key} value={key}>{label(key)}</option>)}
          {target && <option value="restore">Restore original selection</option>}
        </select>
      </label>
      {choice && <>
        <p>{choice === "restore" ? "Use the original selection again." :
          "Use the center of this control when it is visible and unique."} The original comment and selection stay unchanged.</p>
        <FormButton size="sm" disabled={!!pending} onClick={() => {
          if (choice !== "restore" && !isPlacementKey(choice)) return;
          void run({action:"correct-pin",eventId,expectedRevision:revision,changeId:crypto.randomUUID(),
            target:choice === "restore" ? null : choice,controlVersion:1});
        }}>Confirm placement</FormButton>
      </>}
      {head && <details>
        <summary>Placement history</summary>
        <ol aria-label="Placements, newest first" className="space-y-2">
          {history.map(row => <li key={row.revision}>{row.revision} · {label(row.target)}
            <time className="fm-meta block" dateTime={row.recordedAt}>{new Date(row.recordedAt).toLocaleString()}</time>
          </li>)}
        </ol>
        {last && last.revision > 1 && <FormButton size="sm" disabled={!!pending}
          onClick={() => run({action:"read-pin",eventId,before:last.revision})}>Older placements</FormButton>}
      </details>}
    </>}
  </section>;
}
