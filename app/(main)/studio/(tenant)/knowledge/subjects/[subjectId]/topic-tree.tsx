"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BookOpen, CircleDashed, FileText, ListTree, MoreHorizontal, Pin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import type { KnowledgeTopicNode } from "@/lib/studio/knowledge-base";
import { subjectHref, topicOptions, withReadingLevel } from "@/lib/studio/knowledge-screens-presenter";
import { LevelLink as Link, useReadingLevel } from "./reading-level";
import { TopicStructureDialog, type TopicOperation } from "./topic-structure-dialog";
import { KnowledgeDependencyDialog } from "../dependency-dialog";

type TopicMenuOperation = TopicOperation | "remove";

export function TopicTree({ locationId, tree, selected, editable, editableRoot = editable, marked, category, categoryTopics }: {
  locationId: string; tree: KnowledgeTopicNode; selected: string; editable: boolean; editableRoot?: boolean;
  /** The chosen AI category. A rail link keeps it only for topics whose branch has takeaways of that category. */
  category?: string; categoryTopics?: string[];
  /** The topic a change waits in. The rail marks it with a dot while a change is under review. */
  marked?: string;
}) {
  const router = useRouter();
  const { chosen } = useReadingLevel();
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
  const sheetTrigger = useRef<HTMLButtonElement>(null);
  const focusedMenu = useRef<HTMLButtonElement | null>(null);
  const [sheet, setSheet] = useState(false);
  const [editor, setEditor] = useState<{ node: KnowledgeTopicNode; operation: TopicMenuOperation; opening: number }>();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [status, setStatus] = useState("");
  const options = topicOptions(tree);
  const structureEditor = editor && editor.operation !== "remove" ? { ...editor, operation: editor.operation } : undefined;

  function edit(node: KnowledgeTopicNode, operation: TopicMenuOperation, trigger: HTMLButtonElement | null) {
    focusedMenu.current = trigger;
    setEditor(previous => ({ node, operation, opening: (previous?.opening ?? 0) + 1 }));
    setDialogOpen(true);
    setStatus("");
  }

  function restoreFocus() {
    const trigger = focusedMenu.current;
    if (trigger?.isConnected && trigger.getClientRects().length) trigger.focus();
    else if (sheet) sheetTitleRef.current?.focus();
    else if (sheetTrigger.current?.getClientRects().length) sheetTrigger.current.focus();
    else titleRef.current?.focus();
  }

  const keep = category ? new Set(categoryTopics) : undefined;
  const hrefFor = (id: string) => subjectHref(tree.id, id, undefined, 0, keep?.has(id) ? category : undefined);
  const branchProps = { hrefFor, selected, marked, editable, editableRoot, onSelect: () => setSheet(false), onEdit: edit };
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
      {(tree.children.length > 0 || editableRoot) && <Sheet open={sheet} onOpenChange={setSheet}>
        <SheetTrigger asChild><Button ref={sheetTrigger} size={null} variant={null} className="studio-action studio-action-compact shrink-0">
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
    {editor?.operation === "remove"
      ? <KnowledgeDependencyDialog kind="topic" locationId={locationId} subjectId={tree.id} id={editor.node.id}
        name={editor.node.name} open={dialogOpen} onOpen={setDialogOpen} onCloseFocus={restoreFocus}
        onSaved={parentId => {
          focusedMenu.current = null;
          setStatus("Topic removed.");
          setDialogOpen(false);
          if (selected === editor.node.id && parentId) {
            setSheet(false);
            router.replace(withReadingLevel(hrefFor(parentId), chosen));
          } else router.refresh();
        }} />
      : <TopicStructureDialog open={dialogOpen} editor={structureEditor}
        tree={tree} locationId={locationId} onClose={() => setDialogOpen(false)} restoreFocus={restoreFocus}
        onSaved={(topicId, operation) => {
          setStatus({ rename: "Name saved.", move: "Topic moved.", merge: "Topics merged.",
            split: "Topic split.", pins: "Pins saved." }[operation]);
          setDialogOpen(false);
          if (operation === "split") {
            setSheet(false);
            router.push(hrefFor(topicId));
          }
          router.refresh();
        }} />}
  </div>;
}

function ChangeDot() {
  return <><span className="kf-dot" aria-hidden="true" /><span className="sr-only"> (a change waits here)</span></>;
}

function TopicBranch({ node, hrefFor, selected, marked, editable, editableRoot, onEdit, onSelect }: {
  node: KnowledgeTopicNode; hrefFor: (id: string) => string; selected: string; marked?: string; editable: boolean; editableRoot: boolean;
  onEdit: (node: KnowledgeTopicNode, operation: TopicMenuOperation, trigger: HTMLButtonElement | null) => void; onSelect: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const openingEditor = useRef<TopicMenuOperation>(null);
  const commands: Array<{ operation: TopicMenuOperation; label: string }> = node.parent_id
    ? [{ operation: "rename", label: "Rename" }, { operation: "move", label: "Move" },
      { operation: "split", label: "Split" }, { operation: "merge", label: "Merge" }, { operation: "pins", label: "Manage pins" },
      ...(!node.children.length && editableRoot ? [{ operation: "remove" as const, label: "Remove empty topic" }] : [])]
    : [{ operation: "rename", label: "Rename" }];
  const Icon = !node.parent_id ? BookOpen : node.kind === "page" ? FileText : CircleDashed;
  return <li>
    <div className="group/rail flex items-start gap-0.5">
      <Link href={hrefFor(node.id)} scroll={node.depth < 2} aria-current={selected === node.id ? "page" : undefined} onClick={onSelect}
        className="knowledge-rail-item min-w-0 flex-1"><Icon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{node.parent_id ? node.name : "Overview"}</span>{marked === node.id ? <ChangeDot /> : null}
        {node.namePinned || node.positionPinned ? <>
          <Pin className="ml-auto size-3 shrink-0" aria-hidden="true" />
          <span className="sr-only">{node.namePinned && " Name pinned."}{node.positionPinned && " Position pinned."}</span>
        </> : null}
      </Link>
      {(node.parent_id ? editable : editableRoot) ? <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button ref={trigger} variant="ghost" size="icon" className="size-[34px] shrink-0 hover:bg-[var(--studio-soft)] [@media(hover:hover)]:opacity-0 group-hover/rail:opacity-100 group-focus-within/rail:opacity-100" aria-label={`Actions for ${node.name}`}><MoreHorizontal className="size-4" aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" onCloseAutoFocus={event => {
          const operation = openingEditor.current;
          if (!operation) return;
          event.preventDefault();
          openingEditor.current = null;
          trigger.current?.focus();
          requestAnimationFrame(() => { if (trigger.current) onEdit(node, operation, trigger.current); });
        }}>
          {commands.map(({ operation, label }) => <DropdownMenuItem key={operation} className="min-h-10"
            onSelect={() => { openingEditor.current = operation; }}>{label}</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu> : null}
    </div>
    {node.children.length ? <ul className="ml-2 border-l pl-1">
      {node.children.map(child => <TopicBranch key={child.id} node={child} hrefFor={hrefFor} selected={selected} marked={marked} editable={editable} editableRoot={editableRoot} onEdit={onEdit} onSelect={onSelect} />)}
    </ul> : null}
  </li>;
}
