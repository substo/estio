import type { DiffPart } from "@/lib/studio/knowledge-text-diff";
import { boldText } from "../../reading-bullet";

export type View = "changes" | "result";

/**
 * Removed text is struck through on a red tint and added text sits on a green tint. Both stay in the markup: the Result view
 * hides removed text and the tint with CSS, so switching views never re-renders the passage.
 */
/** `marked` reads **bold** in bullets; a paragraph of full text is shown exactly as written. */
export function DiffText({ parts, view, marked = false }: { parts: DiffPart[]; view: View; marked?: boolean }) {
  // Bold markers can sit on either side of a change, so each side keeps its own bold state across the parts.
  const added = { bold: false }, removed = { bold: false };
  return <p className="knowledge-diff whitespace-pre-wrap" data-view={view}>
    {parts.map((part, index) => {
      if (part.type === "same") { const nodes = marked ? boldText(part.text, added) : part.text; removed.bold = added.bold; return <span key={index}>{nodes}</span>; }
      if (part.type === "removed") return <del key={index}><span className="sr-only">Removed: </span>{marked ? boldText(part.text, removed) : part.text}</del>;
      return <ins key={index}><span className="sr-only">Added: </span>{marked ? boldText(part.text, added) : part.text}</ins>;
    })}
  </p>;
}

export function ViewToggle({ view, onChange, label }: { view: View; onChange: (view: View) => void; label: string }) {
  return <div role="group" aria-label={label} className="knowledge-levels">
    {([["changes", "Changes"], ["result", "Result"]] as const).map(([value, name]) =>
      <button key={value} type="button" aria-pressed={view === value} onClick={() => onChange(value)}>{name}</button>)}
  </div>;
}

