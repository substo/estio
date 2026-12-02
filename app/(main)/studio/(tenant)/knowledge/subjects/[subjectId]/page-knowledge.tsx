import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { CODE_LAYERS, CODE_LAYER_LENS, freshnessLabel, formatVerified, shortSha } from "@/lib/studio/knowledge-code-policy";
import type { PageKnowledge } from "@/lib/studio/knowledge-code-context";

type Tree = { label: string; path: string; links: Array<{ key: string; route: string; kind: string }>; children: Map<string, Tree> };

function routeTree(pages: Tree["links"]) {
  const root: Tree = { label: "/", path: "", links: [], children: new Map() };
  for (const page of pages) {
    let node = root;
    for (const label of page.route.split("/").filter(Boolean)) {
      let child = node.children.get(label);
      if (!child) {
        child = { label, path: `${node.path}/${label}`, links: [], children: new Map() };
        node.children.set(label, child);
      }
      node = child;
    }
    node.links.push(page);
  }
  return root;
}

function RouteBranch({ node, selected, href }: { node: Tree; selected: string; href: string }) {
  const children = [...node.children.values()];
  const links = node.links.map(link => <Link key={link.key} href={`${href}?code=${encodeURIComponent(link.key)}`}
    aria-label={`${link.kind === "api" ? "API" : "Page"} ${link.route}`}
    aria-current={link.key === selected ? "page" : undefined}
    className="block rounded px-2 py-1.5 text-sm [overflow-wrap:anywhere] hover:bg-muted aria-[current=page]:bg-muted aria-[current=page]:font-medium">
    {children.length ? link.kind === "api" ? "API" : "Index page" : node.label}{!children.length && link.kind === "api" ? " · API" : ""}
  </Link>);
  if (!children.length) return <>{links}</>;
  const selectedRoute = selected.split(":")[1];
  return <details open={!node.path || selectedRoute === node.path || selectedRoute?.startsWith(node.path + "/")}>
    <summary className="cursor-pointer rounded px-2 py-1.5 text-sm hover:bg-muted">{node.label}</summary>
    <div className="ml-2 min-w-0 border-l pl-2">
      {links}
      {children.map(child => <RouteBranch key={child.label} node={child} selected={selected} href={href} />)}
    </div>
  </details>;
}

export function PageKnowledgeView({ pages, page, subjectId }: { pages: Tree["links"]; page: PageKnowledge | null; subjectId: string }) {
  if (!pages.length && !page) return null;
  const feature = page?.feature;
  return <section aria-labelledby="page-knowledge-title" className="min-w-0 space-y-3">
    <h2 id="page-knowledge-title" className="text-xl font-semibold">Page knowledge</h2>
    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
      <nav aria-label="App routes" className="max-h-72 min-w-0 overflow-y-auto rounded-lg border p-2 lg:max-h-[38rem]">
        <RouteBranch node={routeTree(pages)} selected={feature?.key ?? ""} href={`/studio/knowledge/subjects/${subjectId}`} />
      </nav>
      {page && feature ? <article className="min-w-0 space-y-4 rounded-lg border p-4 [overflow-wrap:anywhere]">
        <header className="flex flex-wrap items-start justify-between gap-2">
          <h3 className="font-mono text-lg font-semibold">{feature.route}</h3>
          <Badge variant={page.removed ? "outline" : "secondary"}>{page.removed ? "Stale: code removed" : formatVerified(page.sha, page.date)}</Badge>
        </header>
        {!page.removed && page.layers?.headline && <div className="space-y-2 border-t pt-3">
          <p className="font-semibold">{page.layers.headline} <span className="text-xs font-normal text-muted-foreground">L4</span></p>
          <p className="text-sm">{page.layers.summary} <span className="text-xs text-muted-foreground">L3</span></p>
          {page.layers.stale && <Badge variant="outline">Summary due for refresh</Badge>}
          {page.layers.brief && <details>
            <summary className="cursor-pointer text-sm font-medium">Brief <span className="text-xs text-muted-foreground">L2</span></summary>
            <p className="my-2 whitespace-pre-wrap text-sm">{page.layers.brief.replace(/\[t:[0-9a-f-]{36}\]/gi, "")}</p>
            <ul aria-label="Cited takeaways" className="flex flex-wrap gap-2 text-xs">
              {page.layers.citations.map(id => <li key={id}><Link className="underline" href={`/studio/knowledge/${id}#citations`}>{shortSha(id)}</Link></li>)}
            </ul>
          </details>}
        </div>}
        {CODE_LAYERS.map((layer, index) => {
          const takeaways = page.takeaways.filter(t => t.lens === CODE_LAYER_LENS[layer]);
          return <details key={layer} open={index < 2} className="border-t pt-2">
            <summary className="cursor-pointer py-1 text-sm font-medium">{layer}{takeaways.length > 0 && <span className="ml-1 text-xs text-muted-foreground">L1</span>}</summary>
            {takeaways.length > 0 && <ul aria-label="L1 takeaways" className="mt-2 space-y-2 text-sm">{takeaways.map(item => <li key={item.id} className="space-y-1">
              <Link className="hover:underline" href={`/studio/knowledge/${item.id}#citations`}>{item.statement}</Link>
              <div><Badge variant={item.state === "verified" ? "secondary" : "outline"}>{freshnessLabel(item.state, item.sha, item.date)}</Badge></div>
            </li>)}</ul>}
            {!page.removed && <>
              {layer === "Overview" && !takeaways.length && <p className="mt-2 text-sm">{feature.kind === "api" ? "API route" : "Next.js page"} · {feature.files.length} mapped files</p>}
              {layer === "How it works" && <ul className="mt-2 space-y-1 text-sm">
                {feature.operations?.slice(0, 6).map(call => <li key={call.path + call.name}>Calls <code>{call.name}</code><span className="block text-xs text-muted-foreground">{call.path}:{call.from}</span></li>)}
                {feature.actions.slice(0, 8).map(action => <li key={action}>Action <code>{action}</code></li>)}
                {feature.apis.map(api => <li key={api}>API <code>{api}</code></li>)}
                {feature.jobs.map(job => <li key={job}>Job <code>{job}</code></li>)}
              </ul>}
              {layer === "Implementation" && <div className="mt-2 space-y-2 text-sm">
                <ul className="space-y-1">{feature.functions.slice(0, 16).map(fn => <li key={fn.path + fn.name}><code>{fn.name}({fn.params})</code><span className="block text-xs text-muted-foreground">{fn.path}:{fn.from}</span></li>)}</ul>
                {[["Tables", feature.tables], ["SQL functions", feature.sqlFunctions], ["Companion handlers", feature.handlers], ["AI workflows and prompts", feature.ai], ["Settings keys", [...feature.env, ...(feature.settings ?? [])]]].map(([label, values]) =>
                  values.length ? <p key={String(label)}>{label} · {Array.isArray(values) && values.join(", ")}</p> : null)}
                <details><summary className="cursor-pointer">Mapped files</summary><ul className="mt-2 space-y-1">{feature.files.map(file => <li key={file.path}><code>{file.path}</code> <span className="text-xs text-muted-foreground">{shortSha(file.blob)}{file.from ? ` · line ${file.from}` : ""}</span></li>)}</ul></details>
              </div>}
              {layer === "History" && <ul className="mt-2 space-y-1 text-sm">{feature.history.map(commit => <li key={commit.sha}><code title={commit.sha}>{shortSha(commit.sha)}</code> · {commit.at.slice(0, 10)} · {commit.subject}
                {page.conversationLinks?.filter(link => link.sha === commit.sha).map(link => <Link key={link.id} href={`/studio/library/${link.id}`} className="block text-xs text-primary hover:underline">{link.title}</Link>)}
              </li>)}</ul>}
              {layer === "Open items" && <ul className="mt-2 space-y-1 text-sm">{feature.open.map(item => <li key={item.path + item.line}>{item.text} <code className="text-xs text-muted-foreground">{item.path}:{item.line}</code></li>)}</ul>}
            </>}
          </details>;
        })}
      </article> : <p className="text-sm text-muted-foreground">Choose a route to read its current code knowledge.</p>}
    </div>
  </section>;
}
