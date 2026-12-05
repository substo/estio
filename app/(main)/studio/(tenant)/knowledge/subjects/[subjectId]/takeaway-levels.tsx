"use client";

import { useRef, useState, type FormEvent } from "react";
import { MoreHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ReadingLevelCommand } from "@/lib/studio/knowledge-reading-levels";
import { ReadingBulletText } from "../../reading-bullet";
import { preserveReadingBulletCitations, readingBulletLines, readingBulletsFromLines, readingBulletText, readingLevels, type ReadingLevels, type ReadingLevelReview } from "@/lib/studio/knowledge-reading-levels-policy";
import type { KnowledgeTakeaway } from "@/lib/studio/knowledge-screens-data";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { submitReadingLevelCommand } from "../actions";

const buttonClass = "studio-action studio-action-compact";

export function TakeawayLevels({ locationId, item }: { locationId: string; item: KnowledgeTakeaway }) {
  return <ReadingLevelEditor locationId={locationId} targetId={item.id} kind="takeaway" menu text={item.statement}
    version={item.version} levels={item.outline} review={item.levelReview} />;
}

export function ReadingLevelEditor({ locationId, kind, targetId, text, version, levels, review, headline, menu }: {
  menu?: boolean; locationId: string; kind: "takeaway" | "topic"; targetId: string; text: string; version?: string;
  levels?: ReadingLevels | null; review?: ReadingLevelReview | null; headline?: string;
}) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const [dialog, setDialog] = useState<"editText" | "editLevels" | null>(null);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement | null>(null);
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
      const result = await submitReadingLevelCommand(locationId, action === "queue" || action === "regenerate" ? { ...base, action } : { ...base, action, input });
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

  function readLevels(form: FormData, prefix: string, previous: ReadingLevels | null | undefined, reviewing = false) {
    const texts = readingBulletsFromLines(String(form.get(prefix + "bullets") ?? ""));
    return readingLevels.safeParse({
      headline: String(form.get(prefix + "headline") ?? ""),
      bullets: preserveReadingBulletCitations(texts, previous, reviewing && typeof previous?.bullets[0] === "object"),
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
      const parsed = readLevels(form, "", levels);
      if (!parsed.success) { setError("Enter a headline and three to six bullets, one per line."); return; }
      if (await send("editLevels", { ...revision, levels: parsed.data })) setDialog(null);
    }
  }

  async function acceptEdited(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!proposal || !review?.jobId) return;
    const form = new FormData(event.currentTarget);
    const own = proposal.levels ? readLevels(form, "", proposal.levels, true) : null;
    const parent = proposal.parent ? readLevels(form, "parent-", proposal.parent, true) : null;
    if (own?.success === false || parent?.success === false) {
      setError("Enter a headline and three to six bullets for each set of levels.");
      return;
    }
    const fullText = proposal.fullText === null ? null : String(form.get("text") ?? "").trim();
    if (await send("accept", { jobId: review.jobId, output: { levels: own?.data ?? null, parent: parent?.data ?? null, fullText } })) setEditing(false);
  }

  const showGenerate = Boolean(text) && (!levels || review?.state !== "current") && !(menu && levels && !review);
  const generateLabel = review?.state === "full" ? "Suggest full text" : levels ? "Regenerate levels" : "Generate levels";
  // A topic regenerates its whole branch (subtopics and takeaways) from the current full text.
  const branchAction = kind === "topic";
  const statusClass = `${menu ? "order-2 basis-full " : ""}text-xs text-muted-foreground`;

  return <div className={menu ? "contents" : "space-y-2"}>
    {proposal && review?.jobId && <section className={`studio-question space-y-2${menu ? " order-2 mt-1 basis-full" : ""}`} aria-label="Reading level proposal">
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
    {(menu || !proposal) && <div className={menu ? "contents" : "flex flex-wrap items-center gap-1.5"}>
      {proposal ? null : running ? <span role="status" className={statusClass}>Preparing reading levels on your Mac…</span> : <>
        {review?.state === "full" && <span className={`${menu ? "order-2 basis-full " : ""}text-sm font-medium`}>Full text may be out of date</span>}
        {review?.state === "derive" && levels && <span className={statusClass}>Reading levels need an update</span>}
        {review?.jobStatus === "failed" && <span className={statusClass}>Generation stopped</span>}
        {!menu && showGenerate && <Button size={null} variant={null} className={buttonClass} disabled={pending}
          onClick={() => void send("queue")}>{generateLabel}</Button>}
      </>}
      {menu && <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button ref={trigger} variant="ghost" size="icon" className="size-9 shrink-0 hover:bg-[var(--studio-soft)]"
          aria-label={branchAction ? "Topic actions" : "Section actions"}><MoreHorizontal className="size-4" aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {!proposal && !running && branchAction && text && <DropdownMenuItem className="min-h-10" disabled={pending} onSelect={() => void send("regenerate")}>{levels ? "Regenerate levels for this topic" : "Generate levels for this topic"}</DropdownMenuItem>}
          {!proposal && !running && !branchAction && showGenerate && <DropdownMenuItem className="min-h-10" disabled={pending} onSelect={() => void send("queue")}>{generateLabel}</DropdownMenuItem>}
          {kind === "takeaway" && <DropdownMenuItem className="min-h-10" onSelect={() => setDialog("editText")}>Edit full text</DropdownMenuItem>}
          {text && <DropdownMenuItem className="min-h-10" onSelect={() => setDialog("editLevels")}>Edit bullets and headline</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>}
      <Dialog open={dialog !== null} onOpenChange={open => { if (!open && !pending) { setDialog(null); setError(""); } }}>
        {!menu && kind === "takeaway" && <DialogTrigger asChild>
          <Button size={null} variant={null} className={buttonClass} onClick={() => setDialog("editText")}>Edit full text</Button>
        </DialogTrigger>}
        {!menu && text && <DialogTrigger asChild>
          <Button size={null} variant={null} className={buttonClass} onClick={() => setDialog("editLevels")}>Edit bullets and headline</Button>
        </DialogTrigger>}
        <DialogContent className="max-h-[90dvh] overflow-y-auto" onCloseAutoFocus={menu ? event => { event.preventDefault(); trigger.current?.focus(); } : undefined}>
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
    {error && !dialog && <p role="alert" className="order-2 basis-full text-sm text-destructive">{error}</p>}
  </div>;
}

function LevelFields({ levels, prefix = "" }: { levels: ReadingLevels; prefix?: string }) {
  return <>
    <label className="grid gap-1 text-sm font-medium">Headline
      <Input name={prefix + "headline"} maxLength={100} defaultValue={levels.headline} required />
    </label>
    <label className="grid gap-1 text-sm font-medium">Bullets
      <Textarea name={prefix + "bullets"} rows={6} defaultValue={readingBulletLines(levels.bullets.map(readingBulletText))} required />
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
    <ul className="list-disc space-y-0.5 pl-5">{levels.bullets.map((bullet, index) => <li key={index}><ReadingBulletText text={readingBulletText(bullet)} /></li>)}</ul>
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
