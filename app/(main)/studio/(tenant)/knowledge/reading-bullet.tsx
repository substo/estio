import type { ReactNode } from "react";
import { splitReadingBullet } from "@/lib/studio/knowledge-reading-levels-policy";

/**
 * Bold and nesting for Knowledge bullets. Only `**bold**` is interpreted; everything else is plain text that React escapes.
 * A bullet is one line, optionally with a bold lead label, and may carry "- " sub-bullets on the lines after it.
 */
export function boldText(text: string, state = { bold: false }): ReactNode[] {
  return text.split("**").flatMap((piece, index) => {
    if (index > 0) state.bold = !state.bold;
    return piece ? [state.bold ? <strong key={index}>{piece}</strong> : <span key={index}>{piece}</span>] : [];
  });
}

export function ReadingBulletText({ text }: { text: string }) {
  const { main, subs } = splitReadingBullet(text);
  return <>
    {boldText(main)}
    {subs.length > 0 && <ul className="mt-0.5 list-[circle] space-y-0.5 pl-[18px]" data-testid="bullet-subs">{subs.map((sub, index) => <li key={index}>{boldText(sub)}</li>)}</ul>}
  </>;
}
