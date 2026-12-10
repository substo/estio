"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import type { KnowledgeCheckoutState } from "@/lib/studio/knowledge-watches";
import { useOptionalKnowledgeChatPanel } from "../../../../_components/knowledge-chat-panel";

const folderName = (path: string) => path.replace(/\/+$/, "").split("/").pop() ?? path;

/** Starts learning the project overview on the Knowledge agent by sending it a chat message for the chosen allowed folder. */
export function LearnProjectControl({ checkoutState, initiallyOpen = false }: { checkoutState?: KnowledgeCheckoutState; initiallyOpen?: boolean }) {
  const panel = useOptionalKnowledgeChatPanel();
  const names = [...new Set(checkoutState?.checkouts.map(checkout => folderName(checkout.path)) ?? [])];
  const [open, setOpen] = useState(initiallyOpen);
  const [folder, setFolder] = useState(names[0] ?? "");
  const trigger = useRef<HTMLButtonElement>(null);
  const start = (name: string) => { setOpen(false); panel?.send(`Learn the project overview of ${name}`, trigger.current ?? undefined); };

  if (!names.length) return <Link href="/settings/computer" className="studio-action">Allow a project folder to learn</Link>;
  if (names.length === 1) return <Button ref={trigger} type="button" variant={null} size={null} className="studio-action studio-action-primary"
    disabled={!panel} onClick={() => start(names[0])}>Learn project overview</Button>;
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button ref={trigger} variant={null} size={null} className="studio-action studio-action-primary">Learn project overview</Button></DialogTrigger>
    <DialogContent className="studio-visual-dialog max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Learn project overview</DialogTitle>
        <DialogDescription>The Knowledge agent reads this folder on your Mac, then proposes cited takeaways for you to review. A later run learns only what changed.</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={(event: FormEvent) => { event.preventDefault(); if (folder) start(folder); }}>
        <div className="grid gap-1">
          <Label htmlFor="learn-folder">Project folder</Label>
          <select id="learn-folder" className="min-h-11 w-full rounded-md border bg-background px-2 text-sm" required value={folder} onChange={event => setFolder(event.target.value)}>
            {names.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
        </div>
        <DialogFooter><Button type="submit" disabled={!folder}>Learn project overview</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
