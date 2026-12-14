"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  editorialInstruction, editorialInstructionLimit, editorialRuleLimit, type EditorialCommand, type EditorialMemory,
} from "@/lib/studio/knowledge-editorial-policy";
import { subjectChangeHref } from "@/lib/studio/knowledge-v2-review-policy";
import type { changeEditorialMemory } from "./editorial-memory-action";

type Change = (input?: EditorialCommand) => ReturnType<typeof changeEditorialMemory>;
type Edit = Extract<EditorialCommand, { instruction: string }>;
type Forget = Extract<EditorialCommand, { action: "dismiss" | "forget" }>;

const signalLabels = { edit: "Kept an edit", skip: "Skipped a proposal", undo: "Reversed a change" };
const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

export function EditorialMemorySettings({ subjectId, change }: { subjectId: string; change: Change }) {
  const [open, setOpen] = useState(false);
  const [memory, setMemory] = useState<EditorialMemory>();
  const [edit, setEdit] = useState<Edit | null>(null);
  const [forget, setForget] = useState<Forget | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const forgetOrigin = useRef<HTMLButtonElement>(null);
  const running = useRef(false);
  const editing = edit !== null;

  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);

  function beginEdit(input: Edit) {
    setError("");
    setEdit(input);
  }

  function cancelEdit() {
    setEdit(null);
    setError("");
    heading.current?.focus();
  }

  async function submit(input?: EditorialCommand) {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setError("");
    try {
      const result = await change(input);
      if (result.ok) {
        setMemory(result.data);
        setEdit(null);
        setForget(null);
        if (input) heading.current?.focus();
      } else {
        setError(result.error);
      }
    } catch {
      setError("Studio could not load the current preferences. Open this panel again to check.");
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  const full = memory?.rules.length === editorialRuleLimit;
  const forgetControl = (input: Forget) => {
    const confirming = forget?.action === input.action && (forget.action === "forget"
      ? input.action === "forget" && forget.id === input.id
      : input.action === "dismiss" && forget.pattern === input.pattern);
    const label = input.action === "forget" ? "Forget preference" : "Dismiss suggestion";
    return <AlertDialog open={confirming} onOpenChange={next => {
      if (!running.current) { setForget(next ? input : null); setError(""); }
    }}>
      <AlertDialogTrigger asChild>
        <Button type="button" size="sm" variant="ghost" disabled={pending}
          onClick={event => { forgetOrigin.current = event.currentTarget; }}>{label}</Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto"
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (forgetOrigin.current?.isConnected) forgetOrigin.current.focus();
          else heading.current?.focus();
        }}>
        <AlertDialogHeader>
          <AlertDialogTitle>{label}?</AlertDialogTitle>
          <AlertDialogDescription>
            {input.action === "forget" ? "Future proposals will stop using this preference." : "This suggestion will disappear."}
            {" "}Earlier Review decisions cannot recreate it.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button type="button" variant="destructive" disabled={pending} onClick={() => void submit(input)}>{label}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>;
  };

  function evidenceLinks(receipts: string[]) {
    return receipts.map((receipt, index) => <Link key={receipt} className="text-primary underline underline-offset-2"
      href={subjectChangeHref(subjectId, receipt)}>Review decision {index + 1}</Link>);
  }

  return <section aria-labelledby="editorial-preferences" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
    <div>
      <h2 id="editorial-preferences" className="font-semibold">Editorial preferences</h2>
      <p className="text-sm text-muted-foreground">Guide how your learning jobs write and organize proposals for this subject.</p>
    </div>
    <Dialog open={open} onOpenChange={next => {
      if (running.current) return;
      setOpen(next);
      setMemory(undefined);
      if (next) void submit();
      else { setEdit(null); setForget(null); setError(""); }
    }}>
      <DialogTrigger asChild><Button variant="outline" size="sm">Manage preferences</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto"
        onOpenAutoFocus={event => { event.preventDefault(); heading.current?.focus(); }}
        onEscapeKeyDown={event => { if (running.current) event.preventDefault(); }}
        onInteractOutside={event => { if (running.current) event.preventDefault(); }}>
        <DialogHeader className="pr-5">
          <DialogTitle ref={heading} tabIndex={-1}>Editorial preferences</DialogTitle>
          <DialogDescription>Only your confirmed preferences guide future proposals on your paired Mac.</DialogDescription>
        </DialogHeader>
        {error && !forget && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!memory && pending && <p role="status" className="text-sm">Loading preferences…</p>}
        {!memory && error && <Button variant="outline" onClick={() => void submit()}>Try again</Button>}
        {edit && <form className="grid gap-2 rounded-md border p-3" onSubmit={event => {
          event.preventDefault();
          void submit(edit);
        }}>
          <label htmlFor="editorial-instruction" className="text-sm font-medium">Editorial instruction</label>
          <Input id="editorial-instruction" ref={field} value={edit.instruction}
            disabled={pending} aria-describedby="editorial-instruction-hint"
            onChange={event => setEdit({ ...edit, instruction: Array.from(event.target.value).slice(0, editorialInstructionLimit).join("") })} />
          <p id="editorial-instruction-hint" className="text-xs text-muted-foreground">Use up to {editorialInstructionLimit} characters. Keep private details out.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={pending || !editorialInstruction.safeParse(edit.instruction).success}>
              {edit.action === "confirm" ? "Confirm preference" : "Save preference"}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={cancelEdit}>Cancel</Button>
          </div>
        </form>}
        {memory && <>
          <section aria-labelledby="confirmed-editorial" className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="confirmed-editorial" className="font-medium">Confirmed preferences</h3>
              <Button size="sm" variant="outline" disabled={pending || editing || full}
                onClick={() => beginEdit({ action: "add", id: crypto.randomUUID(), instruction: "" })}>Add preference</Button>
            </div>
            {full && <p className="text-sm text-muted-foreground">All four preference slots are in use.</p>}
            {memory.rules.length === 0 && <p className="text-sm text-muted-foreground">No confirmed preferences yet.</p>}
            <ul className="space-y-2">
              {memory.rules.map(rule => <li key={rule.id} className="space-y-2 rounded-md border p-3 text-sm">
                <p className="break-words">{rule.instruction}</p>
                <p className="text-muted-foreground">{rule.pattern
                  ? rule.active ? "Confirmed from Review decisions." : "Paused because a supporting decision is unavailable."
                  : "Added directly."}</p>
                <div className="flex flex-wrap gap-2">{evidenceLinks(rule.receipts)}</div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={pending || editing}
                    onClick={() => beginEdit({ action: "edit", id: rule.id, version: rule.version, instruction: rule.instruction })}>Edit</Button>
                  {forgetControl({ action: "forget", id: rule.id, version: rule.version })}
                </div>
              </li>)}
            </ul>
          </section>
          <section aria-labelledby="suggested-editorial" className="space-y-2">
            <h3 id="suggested-editorial" className="font-medium">Suggestions</h3>
            {memory.suggestions.length === 0 && <p className="text-sm text-muted-foreground">No repeated patterns to review yet.</p>}
            <ul className="space-y-2">
              {memory.suggestions.map(({ pattern, count, evidence, instruction, receipts }) => <li key={pattern}
                className="space-y-2 rounded-md border p-3 text-sm">
                <p className="break-words">{instruction}</p>
                <p className="text-muted-foreground">{count} independent Review decisions. {pattern === "concise"
                  ? "You removed words from the proposed wording." : "You skipped or reversed this type of change."}</p>
                <div className="flex flex-wrap gap-2">{evidenceLinks(receipts)}</div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={pending || editing || full}
                    onClick={() => beginEdit({ action: "confirm", pattern, evidence, instruction })}>Review suggestion</Button>
                  {forgetControl({ action: "dismiss", pattern, evidence })}
                </div>
              </li>)}
            </ul>
          </section>
          <details className="space-y-2 border-t pt-3">
            <summary className="cursor-pointer text-sm font-medium">Recent Review decisions</summary>
            {memory.observations.length === 0 ? <p className="text-sm text-muted-foreground">No editorial observations yet.</p>
              : <ul className="space-y-1 text-sm">
                {memory.observations.map(item => <li key={item.change_id} className="flex flex-wrap gap-x-2">
                  <Link className="text-primary underline underline-offset-2" href={subjectChangeHref(subjectId, item.receipt)}>
                    {signalLabels[item.signal]}{!item.active && " · Undone"}
                  </Link>
                  <time className="text-muted-foreground" dateTime={item.at}>{dateFormat.format(new Date(item.at))}</time>
                </li>)}
              </ul>}
          </details>
        </>}
      </DialogContent>
    </Dialog>
  </section>;
}
