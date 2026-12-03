"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ReadingLevelCommand } from "@/lib/studio/knowledge-reading-levels";
import { readingLevels, type ReadingLevels, type ReadingLevelReview } from "@/lib/studio/knowledge-reading-levels-policy";
import type { KnowledgeTakeaway } from "@/lib/studio/knowledge-screens-data";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { submitReadingLevelCommand } from "../actions";

const buttonClass = "studio-action studio-action-compact";

export function TakeawayLevels({ locationId, item }: { locationId: string; item: KnowledgeTakeaway }) {
  return <ReadingLevelEditor locationId={locationId} targetId={item.id} kind="takeaway" text={item.statement}
    version={item.version} levels={item.outline} review={item.levelReview} />;
}

export function ReadingLevelEditor({ locationId, kind, targetId, text, version, levels, review, headline }: {
  locationId: string; kind: "takeaway" | "topic"; targetId: string; text: string; version?: string;
  levels?: ReadingLevels | null; review?: ReadingLevelReview | null; headline?: string;
}) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [dialog, setDialog] = useState<"editText" | "editLevels" | null>(null);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const proposal = review?.proposal;
  const running = review?.jobStatus === "queued" || review?.jobStatus === "running";
  const revision = { version: version ?? null, revision: review?.revision ?? null };

  async function send(action: ReadingLevelCommand["action"], input: Record<string, unknown> = {}) {
    if (pending) return false;
    const key = JSON.stringify([action, targetId, input]);
    const base = { requestId: ids.idFor(key), kind, targetId };
    setPending(true);
    setError("");
    try {
      const result = await submitReadingLevelCommand(locationId, action === "queue" ? { ...base, action } : { ...base, action, input });
      if (!result.ok) {
        setError(result.error);
        return false;
      }
      ids.complete(key);
      router.refresh();
      return true;
    } catch {
      setError("The change could not be confirmed. Retry to check the same request.");
      return false;
    } finally {
      setPending(false);
    }
  }

  function readLevels(form: FormData, prefix: string) {
    return readingLevels.safeParse({
      headline: String(form.get(prefix + "headline") ?? ""),
      bullets: String(form.get(prefix + "bullets") ?? "").split(/\r?\n/).map(line => line.trim()).filter(Boolean),
    });
  }

  async function saveDirect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (dialog === "editText") {
      const changed = String(form.get("text") ?? "").trim();
      if (changed === text.trim()) { setDialog(null); return; }
      if (await send("editText", { ...revision, text: changed })) setDialog(null);
    } else {
      const parsed = readLevels(form, "");
      if (!parsed.success) { setError("Enter a headline and three to six bullets, one per line."); return; }
      if (await send("editLevels", { ...revision, levels: parsed.data })) setDialog(null);
    }
  }

  async function acceptEdited(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!proposal || !review?.jobId) return;
    const form = new FormData(event.currentTarget);
    const own = proposal.levels ? readLevels(form, "") : null;
    const parent = proposal.parent ? readLevels(form, "parent-") : null;
    if (own?.success === false || parent?.success === false) {
      setError("Enter a headline and three to six bullets for each set of levels.");
      return;
    }
    const fullText = proposal.fullText === null ? null : String(form.get("text") ?? "").trim();
    if (await send("accept", { jobId: review.jobId, output: { levels: own?.data ?? null, parent: parent?.data ?? null, fullText } })) setEditing(false);
  }

  return <div className="space-y-2">
    {proposal && review?.jobId && <section className="studio-question space-y-2" aria-label="Reading level proposal">
      <h4 className="text-sm font-semibold">{proposal.fullText ? "Update full text to match?" : "Update bullets and headline to match?"}</h4>
      {editing ? <form onSubmit={acceptEdited} className="space-y-2">
        {proposal.levels && <LevelFields levels={proposal.levels} />}
        {proposal.parent && <fieldset className="space-y-2"><legend className="text-sm font-semibold">{review.parentName || "Parent topic"} overview</legend>
          <LevelFields levels={proposal.parent} prefix="parent-" />
        </fieldset>}
        {proposal.fullText && <TextField text={proposal.fullText} maxLength={kind === "topic" ? 12500 : 4000} />}
        <Button size={null} variant={null} className={buttonClass} type="submit" disabled={pending}>Accept edits</Button>
        <Button size={null} variant={null} className={buttonClass} type="button" disabled={pending} onClick={() => setEditing(false)}>Cancel edit</Button>
      </form> : <>
        <div className="studio-question-guess space-y-2 whitespace-pre-wrap break-words text-sm">
          {proposal.levels && <LevelPreview levels={proposal.levels} />}
          {proposal.parent && <div className="border-t pt-2"><p className="text-xs font-semibold">{review.parentName || "Parent topic"} overview</p>
            <LevelPreview levels={proposal.parent} />
          </div>}
          {proposal.fullText && <p>{proposal.fullText}</p>}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button size={null} variant={null} className={`${buttonClass} studio-action-primary`} disabled={pending}
            onClick={() => void send("accept", { jobId: review.jobId })}>Accept</Button>
          <Button size={null} variant={null} className={buttonClass} disabled={pending} onClick={() => setEditing(true)}>Edit</Button>
          <Button size={null} variant={null} className={buttonClass} disabled={pending}
            onClick={() => void send("skip", { jobId: review.jobId })}>Skip</Button>
        </div>
      </>}
    </section>}
    {!proposal && <div className="flex flex-wrap items-center gap-1.5">
      {running ? <span role="status" className="text-xs text-muted-foreground">Preparing reading levels on your Mac…</span> : <>
        {review?.state === "full" && <span className="text-sm font-medium">Full text may be out of date</span>}
        {review?.state === "derive" && levels && <span className="text-xs text-muted-foreground">Reading levels need an update</span>}
        {review?.jobStatus === "failed" && <span className="text-xs text-muted-foreground">Generation stopped</span>}
        {text && (!levels || review?.state !== "current") && <Button size={null} variant={null} className={buttonClass} disabled={pending}
          onClick={() => void send("queue")}>{review?.state === "full" ? "Suggest full text" : "Generate levels"}</Button>}
      </>}
      <Dialog open={dialog !== null} onOpenChange={open => { if (!open && !pending) { setDialog(null); setError(""); } }}>
        {kind === "takeaway" && <DialogTrigger asChild>
          <Button size={null} variant={null} className={buttonClass} onClick={() => setDialog("editText")}>Edit full text</Button>
        </DialogTrigger>}
        {text && <DialogTrigger asChild>
          <Button size={null} variant={null} className={buttonClass} onClick={() => setDialog("editLevels")}>Edit bullets and headline</Button>
        </DialogTrigger>}
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{dialog === "editText" ? "Edit full text" : "Edit bullets and headline"}</DialogTitle>
            <DialogDescription>{dialog === "editText" ? "Saving requests updated reading levels from your Mac." : "Use one line for each of the three to six bullets."}</DialogDescription>
          </DialogHeader>
          <form onSubmit={saveDirect} className="space-y-3">
            {dialog === "editText" ? <TextField text={text} maxLength={4000} /> :
              <LevelFields levels={levels ?? { headline: headline ?? "", bullets: [] }} />}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter><Button type="submit" disabled={pending}>Save</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>}
    {error && !dialog && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}

function LevelFields({ levels, prefix = "" }: { levels: ReadingLevels; prefix?: string }) {
  return <>
    <label className="grid gap-1 text-sm font-medium">Headline
      <Input name={prefix + "headline"} maxLength={100} defaultValue={levels.headline} required />
    </label>
    <label className="grid gap-1 text-sm font-medium">Bullets
      <Textarea name={prefix + "bullets"} rows={6} defaultValue={levels.bullets.join("\n")} required />
    </label>
  </>;
}

function TextField({ text, maxLength }: { text: string; maxLength: number }) {
  return <label className="grid gap-1 text-sm font-medium">Full text
    <Textarea name="text" rows={8} maxLength={maxLength} defaultValue={text} required />
  </label>;
}

function LevelPreview({ levels }: { levels: ReadingLevels }) {
  return <>
    <p className="font-medium">{levels.headline}</p>
    <ul className="list-disc space-y-0.5 pl-5">{levels.bullets.map((bullet, index) => <li key={index}>{bullet}</li>)}</ul>
  </>;
}

export function ReadingLevelPolicy({ locationId, subjectId, autoApply }: { locationId: string; subjectId: string; autoApply: boolean }) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function change() {
    const key = JSON.stringify([subjectId, !autoApply]);
    setPending(true);
    setError("");
    try {
      const result = await submitReadingLevelCommand(locationId, { action: "policy", requestId: ids.idFor(key),
        kind: "topic", targetId: subjectId, input: { autoApply: !autoApply } });
      if (result.ok) { ids.complete(key); router.refresh(); }
      else setError(result.error);
    } catch {
      setError("The change could not be confirmed. Retry to check the same request.");
    } finally { setPending(false); }
  }
  return <div>
    <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={autoApply} disabled={pending}
      onChange={() => void change()} /> Apply reading level updates automatically for this subject</label>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}
