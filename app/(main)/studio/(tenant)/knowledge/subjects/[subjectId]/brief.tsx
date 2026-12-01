import type { ReactNode } from "react";
import Link from "next/link";
import Markdown from "react-markdown";
import type { Parents, Root } from "mdast";
import type { TopicLayers } from "@/lib/studio/knowledge-synthesis";
import { parseBriefCitations } from "@/lib/studio/knowledge-screens-presenter";
import { Badge } from "@/components/ui/badge";
import { disclosureClass, disclosureIcon, KnowledgeDate, linkClass, cardClass } from "../../screen-ui";

function briefCitations(ids: string[]) {
  const cited = new Map(ids.map((id, index) => [id.toLowerCase(), index + 1]));

  function visit(parent: Parents) {
    // Links keep their own text. Citation chips cannot be nested inside another link.
    if (parent.type === "link" || parent.type === "linkReference") return;
    for (let index = 0; index < parent.children.length; index += 1) {
      const child = parent.children[index];
      if (child.type === "text") {
        const parts = parseBriefCitations(child.value);
        if (!parts.some(part => "id" in part && cited.has(part.id))) continue;
        const nodes = parts.map(part => "text" in part ? { type: "text" as const, value: part.text }
          : cited.has(part.id) ? {
            type: "link" as const,
            url: `/studio/knowledge/${part.id}#citations`,
            children: [{ type: "text" as const, value: `Takeaway ${cited.get(part.id)}` }],
          } : { type: "text" as const, value: `[t:${part.id}]` });
        parent.children.splice(index, 1, ...nodes);
        index += nodes.length - 1;
      } else if ("children" in child) {
        visit(child);
      }
    }
  }

  return () => (tree: Root) => visit(tree);
}

export function KnowledgeBriefPanel({ brief, controls }: { brief: TopicLayers | null; controls?: ReactNode }) {
  return <section aria-labelledby="knowledge-summary" className={`${cardClass} space-y-3`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold" id="knowledge-summary">Summary</h2>
        {brief?.pinned ? <Badge variant="secondary">Pinned</Badge> : null}
        {brief?.stale ? <Badge variant="secondary">Needs refresh</Badge> : null}
        {brief?.generatedAt ? <span className="text-xs text-muted-foreground"><KnowledgeDate value={brief.generatedAt} /></span> : null}
      </div>
      {controls}
    </div>
    {brief?.headline ? <p className="break-words font-medium">{brief.headline}</p> : null}
    <p className="max-w-prose whitespace-pre-wrap break-words leading-relaxed">
      {brief?.summary || "No summary yet. Approved takeaways will appear below."}
    </p>
    {brief?.brief ? <details className="group border-t">
      <summary className={`${disclosureClass} text-sm font-medium`}>{disclosureIcon} Read the full brief</summary>
      <div className="prose prose-sm max-w-prose break-words pb-2 dark:prose-invert prose-pre:max-w-full prose-pre:overflow-x-auto">
        <Markdown skipHtml remarkPlugins={[briefCitations(brief.citedInsights)]} components={{
          a: ({ node: _, href, children }) => href?.startsWith("/studio/knowledge/") && href.endsWith("#citations")
            ? <Link href={href} className="mx-0.5 inline-flex rounded-full border bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground no-underline hover:underline">{children}</Link>
            : <a className={linkClass} href={href}>{children}</a>,
          h1: ({ children }) => <h3>{children}</h3>,
          h2: ({ children }) => <h3>{children}</h3>,
          h3: ({ children }) => <h4>{children}</h4>,
          img: () => null,
        }}>{brief.brief}</Markdown>
      </div>
    </details> : null}
  </section>;
}
