"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { BookOpen, CircleDashed, FileText, ListTree, MoreHorizontal } from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import type { KnowledgeTopicNode } from "@/lib/studio/knowledge-base";
import type { SubjectCommand } from "@/lib/studio/knowledge-screen-commands";
import { subjectHref, topicOptions } from "@/lib/studio/knowledge-screens-presenter";
import { useKnowledgeRequestIds } from "../../use-knowledge-request";
import { submitSubjectCommand } from "../actions";
import { LevelLink as Link } from "./reading-level";

type Operation = "rename" | "move" | "merge";

export function TopicTree({ locationId, tree, selected, editable, marked, category, categoryTopics }: {
  locationId: string; tree: KnowledgeTopicNode; selected: string; editable: boolean;
  /** The chosen AI category. A rail link keeps it only for topics whose branch has takeaways of that category. */
  category?: string; categoryTopics?: string[];
  /** The topic a change waits in. The rail marks it with a dot while a change is under review. */
  marked?: string;
}) {
  const router = useRouter();
  const ids = useKnowledgeRequestIds();
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = stripRef.current;
    const active = strip?.querySelector('[aria-current="page"]');
    if (!strip || !active) return;
    const visible = strip.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    if (item.left < visible.left || item.right > visible.right) {
      strip.scrollLeft += item.left - visible.left - 4;
    }
  }, [selected]);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const sheetTitleRef = useRef<HTMLHeadingElement>(null);
  const focusedMenu = useRef<HTMLButtonElement | null>(null);
  const [sheet, setSheet] = useState(false);
  const [editor, setEditor] = useState<{ node: KnowledgeTopicNode; operation: Operation }>();
  const [name, setName] = useState("");
  const [dest, setDest] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [confirmMerge, setConfirmMerge] = useState(false);
  const options = topicOptions(tree);
  const branch = editor ? topicOptions(editor.node) : [];
  const inBranch = new Set(branch.map(({ node }) => node.id));
  const deepest = branch.reduce((depth, { node }) => Math.max(depth, node.depth), editor?.node.depth ?? 0);
  const destinations = editor ? options.filter(({ node }) =>
    !inBranch.has(node.id) && (editor.operation !== "move" || node.id !== editor.node.parent_id) &&
    node.depth + deepest - editor.node.depth + Number(editor.operation === "move") <= 8) : [];

  function edit(node: KnowledgeTopicNode, operation: Operation, trigger: HTMLButtonElement | null) {
    focusedMenu.current = trigger;
    setEditor({ node, operation });
    setName(node.name);
    setDest("");
    setError("");
    setStatus("");
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (pending || !editor) return;
    const { node, operation } = editor;
    const key = JSON.stringify([operation, node.id, operation === "rename" ? name.trim() : dest]);
    const requestId = ids.idFor(key);
    const command: SubjectCommand = operation === "rename"
      ? node.id === tree.id ? { action: "renameSubject", subjectId: node.id, name, requestId }
        : { action: "renameTopic", topicId: node.id, name, requestId }
      : operation === "move" ? { action: "move", topicId: node.id, parentId: dest, requestId }
        : { action: "merge", topicId: node.id, intoId: dest, requestId };
    setPending(true);
    setConfirmMerge(false);
    setError("");
    try {
      const result = await submitSubjectCommand(locationId, command);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      ids.complete(key);
      setStatus(operation === "rename" ? "Name saved." : operation === "move" ? "Topic moved." : "Topics merged.");
      setEditor(undefined);
      if (operation === "merge" && selected === node.id) router.replace(subjectHref(tree.id, dest));
      router.refresh();
    } catch {
      setError("The change could not be confirmed. Retry to check the same request.");
    } finally {
      setPending(false);
    }
  }

  const title = editor?.operation === "rename" ? editor.node.id === tree.id ? "Rename subject" : "Rename topic"
    : editor?.operation === "move" ? "Move topic" : "Merge topic";
  const keep = category ? new Set(categoryTopics) : undefined;
  const hrefFor = (id: string) => subjectHref(tree.id, id, undefined, 0, keep?.has(id) ? category : undefined);
  const branchProps = { hrefFor, selected, marked, subjectId: tree.id, editable, onSelect: () => setSheet(false), onEdit: edit };
  const pageGroups = new Map<string, KnowledgeTopicNode[]>();
  const aspectGroups = new Map<string, KnowledgeTopicNode[]>();
  for (const child of tree.children) {
    if (child.kind === "page") {
      const group = child.group ?? "Other";
      pageGroups.set(group, [...(pageGroups.get(group) ?? []), child]);
    } else {
      const group = child.group ?? "";
      aspectGroups.set(group, [...(aspectGroups.get(group) ?? []), child]);
    }
  }
  const allTopicsLink = <Link href={hrefFor("all")} aria-current={selected === "all" ? "page" : undefined}
    onClick={() => setSheet(false)} className="knowledge-rail-item">All topics</Link>;
  const treeView = <nav aria-label="Topics" className="space-y-3.5">
    <ul>
      <TopicBranch node={{ ...tree, children: [] }} {...branchProps} />
      {tree.children.length ? <li>{allTopicsLink}</li> : null}
    </ul>
    {pageGroups.size ? <section aria-label={tree.pageLabel ?? "Pages"} className="space-y-1">
      <h3 className="knowledge-group-label px-[9px]">{tree.pageLabel ?? "Pages"}</h3>
      {[...pageGroups].sort(([left], [right]) => left.localeCompare(right)).map(([group, pages]) => <div key={group}>
        <h4 className="px-[9px] text-xs text-[color:var(--studio-muted)]">{group}</h4>
        <ul>{pages.map(node => <TopicBranch key={node.id} node={node} {...branchProps} />)}</ul>
      </div>)}
    </section> : null}
    {aspectGroups.size ? <section aria-label={tree.aspectLabel ?? "Across the app"}>
      <h3 className="knowledge-group-label px-[9px]">{tree.aspectLabel ?? "Across the app"}</h3>
      {[...aspectGroups].sort(([left], [right]) => left.localeCompare(right)).map(([group, aspects]) => <div key={group}>
        {group && (aspectGroups.size > 1 || tree.aspectLabel && tree.aspectLabel !== "Across the app") &&
          <h4 className="px-[9px] text-xs text-[color:var(--studio-muted)]">{group}</h4>}
        <ul>{aspects.map(node => <TopicBranch key={node.id} node={node} {...branchProps} />)}</ul>
      </div>)}
    </section> : null}
  </nav>;

  return <div className="knowledge-rail">
    <aside className="knowledge-rail-desktop">
      <h2 tabIndex={-1} ref={titleRef} className="sr-only">Topics</h2>
      {treeView}
    </aside>
    <div className="knowledge-rail-mobile">
      <div className="knowledge-rail-strip" ref={stripRef} role="navigation" aria-label="Topic shortcuts">
        <Link className="knowledge-rail-item" href={hrefFor(tree.id)}
          aria-current={selected === tree.id ? "page" : undefined}>Overview{marked === tree.id ? <ChangeDot /> : null}</Link>
        {tree.children.length ? allTopicsLink : null}
        {options.slice(1).map(({ node }) => {
          const Icon = node.kind === "page" ? FileText : CircleDashed;
          return <Link key={node.id} className="knowledge-rail-item" href={hrefFor(node.id)} scroll={node.depth < 2}
            aria-current={selected === node.id ? "page" : undefined}>
            <Icon className="size-3.5 shrink-0" aria-hidden="true" />
            {node.name}{marked === node.id ? <ChangeDot /> : null}
          </Link>;
        })}
      </div>
      {(tree.children.length > 0 || editable) && <Sheet open={sheet} onOpenChange={setSheet}>
        <SheetTrigger asChild><Button size={null} variant={null} className="studio-action studio-action-compact shrink-0">
          <ListTree className="size-4" aria-hidden="true" /> Topics
        </Button></SheetTrigger>
        <SheetContent side="left" className="studio-visual w-full max-w-[24rem] overflow-y-auto p-4">
          <SheetHeader className="mb-3 text-left">
            <SheetTitle ref={sheetTitleRef} tabIndex={-1}>Topics</SheetTitle>
            <SheetDescription>Choose a topic to read its summary and takeaways.</SheetDescription>
          </SheetHeader>
          {treeView}
          {status ? <p role="status" className="mt-2 text-sm text-muted-foreground">{status}</p> : null}
        </SheetContent>
      </Sheet>}
    </div>
    {status && !sheet ? <p role="status" className="mt-2 text-sm text-muted-foreground">{status}</p> : null}
    <Dialog open={Boolean(editor)} onOpenChange={open => { if (!open && !pending) setEditor(undefined); }}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg" onCloseAutoFocus={event => {
        event.preventDefault();
        const trigger = focusedMenu.current;
        if (trigger?.isConnected) trigger.focus();
        else if (sheet) sheetTitleRef.current?.focus();
        else titleRef.current?.focus();
      }}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{editor?.operation === "rename" ? "Update the name shown in the topic tree."
            : editor?.operation === "move" ? "Choose a new parent topic." : "Choose the topic that will receive these takeaways and subtopics."}</DialogDescription>
        </DialogHeader>
        {editor ? <form onSubmit={submit} className="space-y-4">
          {editor.operation === "rename" ? <label className="grid gap-1.5 text-sm font-medium">
            Name <Input required className="min-h-11" value={name} onChange={event => setName(event.target.value)} maxLength={120} disabled={pending} />
          </label> : <label className="grid min-w-0 gap-1.5 text-sm font-medium">
            {editor.operation === "move" ? "New parent" : "Merge into"}
            <select className="min-h-11 min-w-0 w-full rounded-md border bg-background px-3" required value={dest} onChange={event => setDest(event.target.value)} disabled={pending}>
              <option value="">Choose a destination</option>
              {destinations.map(({ node, path }) => <option value={node.id} key={node.id}>{path.join(" › ") || tree.name}</option>)}
            </select>
          </label>}
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            {editor.operation === "merge" ? <AlertDialog open={confirmMerge} onOpenChange={setConfirmMerge}>
              <AlertDialogTrigger asChild><Button type="button" className="min-h-11" disabled={pending || !dest}>{pending ? "Merging…" : "Review merge"}</Button></AlertDialogTrigger>
              <AlertDialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
                <AlertDialogHeader>
                  <AlertDialogTitle>Merge this topic?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Takeaways and subtopics from {editor.node.name} will move into {destinations.find(({ node }) => node.id === dest)?.node.name}. The original topic will be removed.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel className="min-h-11">Cancel</AlertDialogCancel>
                  <Button type="button" className="min-h-11" onClick={() => void submit()}>Merge topics</Button>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog> : <Button type="submit" className="min-h-11" disabled={pending || (editor.operation === "rename" ? !name.trim() : !dest)}>
              {pending ? "Saving…" : editor.operation === "rename" ? "Save name" : "Move topic"}
            </Button>}
          </DialogFooter>
        </form> : null}
      </DialogContent>
    </Dialog>
  </div>;
}

function ChangeDot() {
  return <><span className="kf-dot" aria-hidden="true" /><span className="sr-only"> (a change waits here)</span></>;
}

function TopicBranch({ node, hrefFor, selected, marked, subjectId, editable, onEdit, onSelect }: {
  node: KnowledgeTopicNode; hrefFor: (id: string) => string; selected: string; marked?: string; subjectId: string; editable: boolean;
  onEdit: (node: KnowledgeTopicNode, operation: Operation, trigger: HTMLButtonElement | null) => void; onSelect: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const openingEditor = useRef(false);
  const options: Operation[] = node.parent_id ? ["rename", "move", "merge"] : ["rename"];
  const Icon = !node.parent_id ? BookOpen : node.kind === "page" ? FileText : CircleDashed;
  return <li>
    <div className="group/rail flex items-start gap-0.5">
      <Link href={hrefFor(node.id)} scroll={node.depth < 2} aria-current={selected === node.id ? "page" : undefined} onClick={onSelect}
        className="knowledge-rail-item min-w-0 flex-1"><Icon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{node.parent_id ? node.name : "Overview"}</span>{marked === node.id ? <ChangeDot /> : null}
      </Link>
      {editable ? <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button ref={trigger} variant="ghost" size="icon" className="size-[34px] shrink-0 hover:bg-[var(--studio-soft)] [@media(hover:hover)]:opacity-0 group-hover/rail:opacity-100 group-focus-within/rail:opacity-100" aria-label={`Actions for ${node.name}`}><MoreHorizontal className="size-4" aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" onCloseAutoFocus={event => {
          if (openingEditor.current) event.preventDefault();
          openingEditor.current = false;
        }}>
          {options.map(operation => <DropdownMenuItem key={operation} className="min-h-10 capitalize"
            onSelect={() => { openingEditor.current = true; onEdit(node, operation, trigger.current); }}>{operation}</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu> : null}
    </div>
    {node.children.length ? <ul className="ml-2 border-l pl-1">
      {node.children.map(child => <TopicBranch key={child.id} node={child} hrefFor={hrefFor} selected={selected} marked={marked} subjectId={subjectId}
        editable={editable} onEdit={onEdit} onSelect={onSelect} />)}
    </ul> : null}
  </li>;
}
