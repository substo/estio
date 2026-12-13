"use client";

import Link from "next/link";
import { useEffect, useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BIN_RETENTION_DAYS } from "@/lib/studio/bin-retention";
import { defaultChoice, pointsRejectedWithoutKeep, travellingParts, type LibraryCascade, type LibraryDeleteChoice } from "@/lib/studio/library-delete-policy";
import { SourceImpactCounts } from "./source-impact-counts";
import { deleteLibraryItemAction, previewLibraryDeleteAction } from "../(tenant)/library/item-actions";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const box = "mt-0.5 h-4 w-4 shrink-0 accent-primary";

/** Preview, then delete: shows exactly what goes with a Library item and lets the user keep what can live on its own. */
export function LibraryDeleteDialog({ locationId, recordId, title, open, onOpenChange, afterDelete, returnFocus }: {
  locationId: string; recordId: string; title: string; open: boolean; onOpenChange: (open: boolean) => void; afterDelete?: string; returnFocus?: () => void;
}) {
  const router = useRouter();
  const id = useId();
  const [cascade, setCascade] = useState<LibraryCascade | null>(null);
  const [choice, setChoice] = useState<LibraryDeleteChoice>({ keepScripts: [], keepKnowledge: true });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, start] = useTransition();
  const [forever, setForever] = useState(false);

  useEffect(() => {
    if (!open) return;
    let current = true;
    setCascade(null); setError(null); setForever(false); setLoading(true);
    previewLibraryDeleteAction(locationId, recordId).then(result => {
      if (!current) return;
      setLoading(false);
      if (!result.ok) { setError(result.error); return; }
      setCascade(result.cascade); setChoice(defaultChoice(result.cascade));
    }).catch(() => { if (current) { setLoading(false); setError("Studio could not load the preview. Try again."); } });
    return () => { current = false; };
  }, [open, locationId, recordId]);

  const confirm = (permanent: boolean) => {
    const stamp = cascade?.impactVersion;
    if (!stamp) return;
    setForever(permanent);
    setError(null);
    start(async () => {
      try {
        const result = await deleteLibraryItemAction(locationId, recordId, choice, stamp, permanent);
        if (!result.ok) {
          setError(result.error);
          if (result.cascade) {
            setCascade(result.cascade);
            setChoice(defaultChoice(result.cascade));
          }
          return;
        }
        onOpenChange(false);
        if (afterDelete) router.push(afterDelete);
        router.refresh();
      } catch {
        setError("Studio could not finish deleting this item. Check the Bin before retrying.");
      }
    });
  };
  const toggleScript = (scriptId: string) => setChoice(c => ({ ...c, keepScripts: c.keepScripts.includes(scriptId) ? c.keepScripts.filter(x => x !== scriptId) : [...c.keepScripts, scriptId] }));
  const k = cascade?.knowledge;
  const goingScripts = cascade ? cascade.scripts.filter(s => !choice.keepScripts.includes(s.id)) : [];
  const blocked = Boolean(cascade?.processing.active);
  const going = cascade ? [...travellingParts(cascade), goingScripts.length ? plural(goingScripts.length, "script") : ""].filter(Boolean).join(", ") : "";
  const keeping = !cascade ? "" : [choice.keepKnowledge && cascade.knowledge.points ? "Knowledge points stay" : "", choice.keepScripts.length ? `${plural(choice.keepScripts.length, "script")} stay${choice.keepScripts.length === 1 ? "s" : ""}` : ""].filter(Boolean).join(". ");

  return <Dialog open={open} onOpenChange={next => { if (!pending) onOpenChange(next); }}>
    <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-lg p-5"
      onCloseAutoFocus={event => { if (returnFocus) { event.preventDefault(); returnFocus(); } }}>
      <DialogHeader className="pr-6 text-left">
        <DialogTitle className="break-words">Delete “{title}”?</DialogTitle>
        <DialogDescription>Items moved to the Bin can be restored for {BIN_RETENTION_DAYS} days. Delete forever removes the item and its files immediately and cannot be undone.</DialogDescription>
      </DialogHeader>
      <div className="space-y-4 text-sm" aria-live="polite" aria-busy={loading}>
        {loading ? <p className="text-muted-foreground">Checking what belongs to this source…</p> : null}
        {error ? <p role="alert" className="text-destructive">{error} {forever ? <Link href="/studio/bin" className="underline">Open Bin</Link> : null}</p> : null}
        {cascade ? <>
          {blocked ? <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-destructive">This source is still being processed on your {cascade.processing.reasons.includes("transcription") ? "Mac (transcription)" : "computer"}. Stop it or wait for it to finish, then delete it.</p> : null}
          <section aria-label="Goes with the source" className="space-y-1.5 rounded-md border p-3">
            <h3 className="font-medium">Always goes with it</h3>
            {travellingParts(cascade).length ? <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">{travellingParts(cascade).map(part => <li key={part}>{part}</li>)}</ul>
              : <p className="text-muted-foreground">The saved details only. No transcript, slides or files.</p>}
            <p className="text-xs text-muted-foreground">These only make sense with the {cascade.kind === "channel" ? "channel" : "video"}, so they cannot be kept on their own.</p>
          </section>
          {cascade.impact && <SourceImpactCounts impact={cascade.impact} />}
          {k && (k.excerpts > 0 || k.points > 0 || Boolean(cascade.impact?.statements)) ? <section aria-label="Knowledge" className="space-y-2 rounded-md border p-3">
            <h3 className="font-medium">Knowledge</h3>
            <p className="text-muted-foreground">{plural(k.excerpts, "saved excerpt")} cited by {k.approved ? plural(k.approved, "approved point") : ""}{k.approved && k.pending ? " and " : ""}{k.pending ? plural(k.pending, "pending point") : ""}{!k.approved && !k.pending ? "no active points" : ""}.</p>
            {k.samples.length ? <ul className="space-y-0.5 pl-5 text-xs text-muted-foreground [list-style:disc]">{k.samples.slice(0, 3).map(s => <li key={s.id} className="break-words">{s.statement}{s.status === "pending" ? " (pending)" : ""}</li>)}</ul> : null}
            <label className="flex cursor-pointer items-start gap-2"><input type="checkbox" className={box} checked={choice.keepKnowledge} onChange={event => setChoice(c => ({ ...c, keepKnowledge: event.target.checked }))} />
              <span><span className="font-medium">Keep current Knowledge</span> <span className="text-muted-foreground">(recommended)</span></span></label>
            <p className="text-xs text-muted-foreground">{choice.keepKnowledge
              ? "Saved answers and exact citations stay available. Citations show when the original has been removed."
              : pointsRejectedWithoutKeep(cascade) > 0
                ? `${plural(pointsRejectedWithoutKeep(cascade), "point")} that rely only on this item may retire when you delete forever. Moving to the Bin keeps Knowledge.`
                : `${plural(cascade.impact?.soleSupport ?? 0, "Statement")} may retire when you delete forever. Moving to the Bin keeps Knowledge.`}</p>
          </section> : null}
          {cascade.scripts.length ? <section aria-label="Scripts and content" className="space-y-2 rounded-md border p-3">
            <h3 className="font-medium">Scripts and content made from it</h3>
            <ul className="space-y-1.5">{cascade.scripts.map(script => { const boxId = `${id}-${script.id}`; return <li key={script.id} className="flex items-start gap-2">
              <input id={boxId} type="checkbox" className={box} checked={choice.keepScripts.includes(script.id)} onChange={() => toggleScript(script.id)} />
              <label htmlFor={boxId} className="min-w-0 cursor-pointer break-words"><span className="font-medium">Keep</span> {script.title}{script.hasScript ? "" : " (no script yet)"}</label></li>; })}</ul>
            <p className="text-xs text-muted-foreground">Kept scripts stay in Content; they lose their link to this source. Scripts you untick go to the Bin with it. Restoring from the Bin brings them back.</p>
          </section> : null}
          {cascade.linkedRecords > 0 ? <p className="text-xs text-muted-foreground">{plural(cascade.linkedRecords, "saved video")} linked to this channel stay in the Library and lose their link to this channel after permanent deletion.</p> : null}
          <p className="rounded-md bg-muted/50 p-3" data-testid="delete-summary"><span className="font-medium">Included in deletion</span> “{cascade.title}”{going ? `, with ${going}` : ""}. <span className="text-muted-foreground">{keeping ? `${keeping}.` : ""}</span></p>
        </> : null}
      </div>
      <DialogFooter className="gap-2 sm:gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button type="button" variant="secondary" disabled={!cascade?.impactVersion || loading || pending || blocked} onClick={() => confirm(false)}>{pending && !forever ? "Moving…" : "Move to Bin"}</Button>
        <Button type="button" variant="destructive" disabled={!cascade?.impactVersion || loading || pending || blocked} onClick={() => confirm(true)}>{pending && forever ? "Deleting…" : "Delete forever"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
