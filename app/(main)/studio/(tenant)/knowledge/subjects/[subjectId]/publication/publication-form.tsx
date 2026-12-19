"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { evidenceHref } from "@/lib/studio/knowledge-evidence-policy";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { knowledgeWebsiteHref, type PublicationOption, type PublicationPreview, type PublicationState } from "@/lib/website/knowledge-publication-policy";
import { knowledgeWebsiteAction } from "./actions";

function PublicText({ title, paragraphs }: { title: string; paragraphs: string[] }) {
  return <div className="min-w-0 space-y-2 break-words rounded-lg border p-4">
    <h3 className="text-lg font-semibold">{title}</h3>
    {paragraphs.map((text, index) => <p key={index} className="whitespace-pre-wrap">{text}</p>)}
  </div>;
}

export function PublicationForm({ state, hostname, locationId, subjectId }: {
  state: PublicationState; hostname: string | null; locationId: string; subjectId: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<PublicationOption[] | null>(null);
  const [title, setTitle] = useState(state.current?.title ?? "");
  const [slug, setSlug] = useState(state.slug ?? "");
  const [selection, setSelection] = useState(() => state.options.filter(option => state.current?.selection.includes(option.statementId)));
  const [preview, setPreview] = useState<PublicationPreview | null>(null);
  const [message, setMessage] = useState("");
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const selectionHeading = useRef<HTMLHeadingElement>(null);
  const editing = useRef(false);
  useEffect(() => {
    if (preview) previewHeading.current?.focus();
    else if (editing.current) selectionHeading.current?.focus();
  }, [preview]);

  function send(command: unknown, success?: string) {
    setMessage("");
    start(async () => {
      try {
        const result = await knowledgeWebsiteAction(locationId, subjectId, command);
        if ("error" in result) setMessage(result.error);
        if ("preview" in result) setPreview(result.preview);
        if ("state" in result) setResults(result.state.options);
        if ("success" in result) {
          editing.current = true;
          setPreview(null);
          setResults(null);
          setMessage(success ?? "");
          router.refresh();
        }
      } catch {
        setMessage("The request failed. Refresh to check the publication status.");
      }
    });
  }

  const options = results ?? state.options;
  const shown = [...options, ...selection.filter(item => !options.some(option => option.statementId === item.statementId))];
  const liveHref = state.current?.live && hostname && state.slug ? knowledgeWebsiteHref(hostname, state.slug) : null;

  return <div className="space-y-5" aria-busy={pending}>
    {(state.current || state.slug) && <section className="space-y-2 rounded-lg border p-4" aria-label="Publication status">
      <p className="font-medium">{state.current?.outOfDate ? "Public version out of date" : state.current ? "Published" : "Withdrawn"}</p>
      {state.current && !state.current.live && <p className="text-sm">The approved page is unavailable at the current website address.</p>}
      <div className="flex flex-wrap items-center gap-3">
        {liveHref && <a className="studio-action" href={liveHref} target="_blank" rel="noreferrer">View public page</a>}
        {state.current && state.generation && <AlertDialog>
          <AlertDialogTrigger asChild><Button disabled={pending} variant="outline">Withdraw page</Button></AlertDialogTrigger>
          <AlertDialogContent className="w-[calc(100%-2rem)]">
            <AlertDialogHeader>
              <AlertDialogTitle>Withdraw this page?</AlertDialogTitle>
              <AlertDialogDescription>The page will stop appearing on the website. Its slug will stay reserved for this subject.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => send({ action: "withdraw", generation: state.generation }, "Page withdrawn.")}>Withdraw page</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>}
      </div>
    </section>}
    <p role="status" className="text-sm">{pending ? "Working…" : message}</p>

    {preview ? <section className="space-y-4" aria-labelledby="publication-preview-heading">
      <h2 id="publication-preview-heading" className="text-xl font-semibold" tabIndex={-1} ref={previewHeading}>Public preview</h2>
      <p className="break-all text-sm">{hostname ? knowledgeWebsiteHref(hostname, preview.slug) : "Connect a verified domain to open the public page."}</p>
      <div className={preview.current ? "grid gap-3 sm:grid-cols-2" : ""}>
        {preview.current && <div className="min-w-0 space-y-2">
          <h3 className="font-medium">Current public version</h3>
          <PublicText title={preview.current.title} paragraphs={preview.current.paragraphs} />
        </div>}
        <div className="min-w-0 space-y-2">
          {preview.current && <h3 className="font-medium">Proposed public version</h3>}
          <PublicText title={preview.title} paragraphs={preview.items.map(item => item.text)} />
        </div>
      </div>
      <details className="space-y-2 rounded-lg border p-4" open>
        <summary className="cursor-pointer font-medium">Private evidence</summary>
        <ol className="space-y-3">
          {preview.items.map(item => <li key={item.statementId} className="min-w-0 break-words rounded-lg bg-muted p-3">
            <p className="font-medium">{item.text}</p>
            <p className="text-sm text-muted-foreground">{item.source || "Saved source"} · Revision {item.revision}</p>
            <blockquote className="whitespace-pre-wrap">{item.quote}</blockquote>
            <Link className="text-sm underline" href={evidenceHref(item.statementId, item.revision, item.evidenceId)}
              target="_blank" rel="noreferrer">Open exact evidence</Link>
          </li>)}
        </ol>
      </details>
      <form className="space-y-3" onSubmit={event => {
        event.preventDefault();
        send({ action: "approve", token: preview.token }, "Page approved and published.");
      }}>
        <label className="flex min-h-10 items-center gap-3"><input type="checkbox" required />I reviewed the exact public text and checked its evidence.</label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={pending}>{preview.current ? "Approve and publish update" : "Approve and publish"}</Button>
          <Button type="button" variant="outline" disabled={pending} onClick={() => { editing.current = true; setPreview(null); setMessage(""); }}>Edit selection</Button>
        </div>
      </form>
    </section> : !state.site ? <p>Set an active address in <Link className="underline" href="/settings/website/domains">Website domains</Link> before you preview a page.</p>
      : !state.available ? <p>This subject is unavailable for publication. Check its visibility and local-only restrictions.</p>
      : <section className="space-y-4" aria-labelledby="publication-selection-heading">
        <h2 className="text-xl font-semibold" id="publication-selection-heading" tabIndex={-1} ref={selectionHeading}>Select statements</h2>
        <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
          event.preventDefault();
          send({ action: "search", query: search });
        }}>
          <label className="min-w-0 grow space-y-1">Search accepted statements
            <Input type="search" value={search} onChange={event => setSearch(event.target.value)} maxLength={120} />
          </label>
          <Button type="submit" variant="outline" disabled={pending}>Search</Button>
        </form>
        <form className="space-y-4" onSubmit={event => {
          event.preventDefault();
          send({ action: "preview", slug: state.slug ?? slug, title, selection });
        }}>
          <fieldset className="space-y-1" disabled={pending}>
            <legend className="pb-2 text-sm text-muted-foreground">{selection.length} of 10 selected</legend>
            {shown.length === 0 && <p>No statements with eligible evidence match this view.</p>}
            {shown.map(item => {
              const selected = selection.some(value => value.statementId === item.statementId);
              return <label key={item.statementId} className="flex min-h-10 min-w-0 cursor-pointer items-start gap-3 rounded-lg border p-3">
                <input type="checkbox" className="mt-1" checked={selected} disabled={!selected && selection.length >= 10}
                  onChange={() => setSelection(current => selected ? current.filter(value => value.statementId !== item.statementId) : [...current, item])} />
                <span className="min-w-0 whitespace-pre-wrap break-words">{item.text}</span>
              </label>;
            })}
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="min-w-0 space-y-1">Public title
              <Input value={title} onChange={event => setTitle(event.target.value)} maxLength={120} required />
            </label>
            <label className="min-w-0 space-y-1">Page slug
              <Input value={state.slug ?? slug} onChange={event => setSlug(event.target.value)} maxLength={63} required readOnly={Boolean(state.slug)} />
            </label>
          </div>
          <Button type="submit" disabled={pending || !selection.length}>Preview public page</Button>
        </form>
      </section>}
  </div>;
}
