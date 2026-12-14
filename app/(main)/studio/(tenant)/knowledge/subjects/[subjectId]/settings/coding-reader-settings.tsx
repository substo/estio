"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import type { CodingGrant } from "@/lib/studio/knowledge-coding-server";
import type { CodingGrantChange, CodingGrantResult } from "./coding-reader-action";

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
type Change = (input: CodingGrantChange) => Promise<CodingGrantResult>;

export function CodingReaderSettings({ grant, change }: { grant: CodingGrant | null; change: Change }) {
  const router = useRouter();
  return <CodingReaderDialog grant={grant} change={change} refresh={() => router.refresh()} />;
}

export function CodingReaderDialog({ grant, change, refresh }: { grant: CodingGrant | null; change: Change; refresh: () => void }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<"rotate" | "revoke" | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [updated, setUpdated] = useState<{ before: CodingGrant | null; grant: CodingGrant } | null>(null);
  const [copied, setCopied] = useState(false);
  const tokenInput = useRef<HTMLInputElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (token) tokenInput.current?.focus();
  }, [token]);
  const current = updated?.before?.id === grant?.id && updated?.before?.revokedAt === grant?.revokedAt
    ? updated?.grant ?? grant : grant;
  const active = current && !current.revokedAt && Date.parse(current.expiresAt) > Date.now() ? current : null;

  async function submit(input: CodingGrantChange) {
    setPending(true);
    setError("");
    try {
      const result = await change(input);
      if ("error" in result) {
        setConfirm(null);
        setError(result.error);
      } else {
        setUpdated({ before: grant, grant: result.grant });
        setConfirm(null);
        setCopied(false);
        setToken(result.token);
      }
    } catch {
      setConfirm(null);
      setError("Studio could not confirm the change. Check the current grant and try again.");
    } finally {
      setPending(false);
      refresh();
    }
  }

  async function copy() {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      setError("");
    } catch {
      setError("Copy the token from the text field.");
    }
  }

  return <section aria-labelledby="coding-agent-access" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
    <div>
      <h2 id="coding-agent-access" className="font-semibold">Coding agent access</h2>
      <p className="text-sm text-muted-foreground">Read approved Knowledge in this subject from your coding agent.</p>
    </div>
    <Dialog open={open} onOpenChange={next => {
      if (pending) return;
      setOpen(next);
      setError("");
      setToken(null);
      setCopied(false);
      if (next) refresh();
    }}>
      <DialogTrigger asChild><Button variant="outline" size="sm">Manage access</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader className="pr-5">
          <DialogTitle>Coding agent access</DialogTitle>
          <DialogDescription>Grant your coding agent 24 hours of read access to approved, Location-visible Knowledge in this subject.
            Your agent may send the material it reads to its model provider.</DialogDescription>
        </DialogHeader>
        {active ? <p className="text-sm">Expires <time dateTime={active.expiresAt}>
          {dateFormat.format(new Date(active.expiresAt))} UTC</time></p>
          : <p className="text-sm">{current?.revokedAt ? "Access revoked." : current ? "Grant expired." : "No active grant."}</p>}
        {token && <div className="min-w-0 space-y-2">
          <label htmlFor="knowledge-grant" className="text-sm font-medium">Grant token</label>
          <input ref={tokenInput} id="knowledge-grant" className="w-full rounded-md border bg-background px-2 py-1 font-mono text-sm"
            type="password" readOnly value={token} onFocus={event => event.currentTarget.select()}
            aria-describedby="knowledge-grant-instructions" autoComplete="off" />
          <p id="knowledge-grant-instructions" className="text-sm text-muted-foreground">
            Copy the token before closing this dialog. Save it in the private file configured for your MCP client.
          </p>
          <Button size="sm" variant="outline" onClick={() => void copy()}>Copy token</Button>
          {copied && <span role="status" className="ml-2 text-sm">Copied</span>}
        </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          {active ? (["rotate", "revoke"] as const).map(action => <AlertDialog key={action} open={confirm === action} onOpenChange={next => {
            if (pending) return;
            setConfirm(next ? action : null);
            setError("");
          }}>
            <AlertDialogTrigger asChild>
              <Button size="sm" variant="outline" disabled={pending}>{action === "rotate" ? "Rotate token" : "Revoke access"}</Button>
            </AlertDialogTrigger>
            <AlertDialogContent className="max-h-[90dvh] overflow-y-auto" onCloseAutoFocus={event => {
              const next = create.current;
              if (next) { event.preventDefault(); next.focus(); }
            }}>
              <AlertDialogHeader>
                <AlertDialogTitle>{action === "rotate" ? "Rotate the token?" : "Revoke coding agent access?"}</AlertDialogTitle>
                <AlertDialogDescription>{action === "rotate"
                  ? "The current token stops working. Copy the replacement token to resume access."
                  : "The current token stops working. Issue a new grant to restore access."}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
                <Button variant={action === "revoke" ? "destructive" : "default"} disabled={pending}
                  onClick={() => void submit({ action, id: active.id })}>
                  {pending ? "Saving…" : action === "rotate" ? "Rotate token" : "Revoke access"}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>) :
            <Button ref={create} size="sm" disabled={pending} onClick={() => void submit({ action: "issue" })}>
              {pending ? "Creating…" : "Create grant"}
            </Button>}
        </div>
      </DialogContent>
    </Dialog>
  </section>;
}
