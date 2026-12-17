"use client";
import { useKnowledgeChatPanel } from "./knowledge-chat-panel";

/** A full navigation runs the editor's unsaved-change guard and reads the current source links. */
export function ScriptNavigation({ sources, canReuseAnswer }: {
  sources: { title: string; href: string }[]; canReuseAnswer: boolean;
}) {
  const panel = useKnowledgeChatPanel();
  if (!sources.length && !canReuseAnswer) return null;
  const links = sources.map(source => <a key={source.href} href={source.href}
      className="inline-flex min-h-10 max-w-full items-center gap-1 font-medium text-primary underline">
      <span className="shrink-0">{sources.length === 1 ? "Back to source" : "Open source"}</span>
      <span className="truncate"> · {source.title}</span>
    </a>);
  return <nav aria-label="Script research" className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-sm">
    {sources.length > 1 ? <details className="min-w-0 max-w-full">
      <summary className="cursor-pointer font-medium">Linked sources ({sources.length})</summary>
      <div className="grid min-w-0">{links}</div>
    </details> : links}
    {canReuseAnswer ? <p className="text-muted-foreground">
      <button type="button" className="min-h-10 font-medium text-primary underline"
        onClick={event => panel.show(event.currentTarget)}>Review answers in Ask AI</button>
      {" "}and select <strong>Use as brief</strong> on an answer.
    </p> : null}
  </nav>;
}
