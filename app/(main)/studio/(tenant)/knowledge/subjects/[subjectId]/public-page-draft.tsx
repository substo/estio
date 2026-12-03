"use client";

import { useId, useState, useTransition } from "react";
import { FileText } from "lucide-react";
import Markdown from "react-markdown";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { KnowledgePublicDraft } from "@/lib/studio/knowledge-public-draft";
import { publicPageDraftAction } from "../actions";

export function PublicPageDraft({ locationId, subjectId, initial }: {
  locationId: string; subjectId: string; initial: KnowledgePublicDraft | null;
}) {
  const [draft, setDraft] = useState(initial);
  const [content, setContent] = useState(initial?.content ?? "");
  const [preview, setPreview] = useState(true);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [pending, start] = useTransition();
  const id = useId();

  function save() {
    setError("");
    setSaved("");
    start(async () => {
      const result = await publicPageDraftAction(locationId, subjectId, draft ? { version: draft.version, content } : null);
      if (result.error || !result.draft) {
        setError(result.error ?? "The public page draft could not be saved.");
        return;
      }
      setDraft(result.draft);
      setContent(result.draft.content);
      setSaved("Draft saved.");
      setPreview(true);
    });
  }

  return <Dialog>
    <DialogTrigger asChild>
      <Button type="button" variant={null} size={null} className="studio-action"><FileText aria-hidden className="size-4" />{draft ? "Public page draft" : "Draft public page"}</Button>
    </DialogTrigger>
    <DialogContent className="studio-visual-dialog max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>Public page draft</DialogTitle>
        <DialogDescription>A private, editable draft based on approved takeaways.</DialogDescription>
      </DialogHeader>
      {draft && <div className="min-w-0 space-y-3">
        <Button type="button" variant="outline" size="sm" onClick={() => setPreview(!preview)}>{preview ? "Edit draft" : "Preview draft"}</Button>
        {preview ? <div className="prose prose-sm max-w-none break-words rounded-lg border p-4 dark:prose-invert">
          <Markdown skipHtml components={{ img: () => null, a: ({ children }) => <>{children}</> }}>{content}</Markdown>
        </div> : <div className="space-y-1.5">
          <Label htmlFor={id}>Page copy (Markdown)</Label>
          <Textarea id={id} value={content} maxLength={16_000} rows={14} onChange={event => {
            setContent(event.target.value);
            setSaved("");
          }} />
        </div>}
      </div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {saved && <p role="status" className="text-sm text-muted-foreground">{saved}</p>}
      <DialogFooter>
        <Button type="button" onClick={save} disabled={pending || Boolean(draft && (!content.trim() || content === draft.content))}>
          {pending ? "Saving…" : draft ? "Save draft" : "Draft public page"}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
