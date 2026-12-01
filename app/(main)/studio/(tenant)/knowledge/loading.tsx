export default function KnowledgeLoading() {
  return <main className="mx-auto w-full max-w-6xl space-y-4 p-4 md:p-8" aria-busy="true">
    <p role="status" className="text-sm text-muted-foreground">Loading Knowledge…</p>
    <div aria-hidden className="grid gap-3 sm:grid-cols-2">
      {[1, 2].map(item => <div key={item} className="h-28 rounded-xl border bg-muted/40 motion-safe:animate-pulse" />)}
    </div>
  </main>;
}
