"use client";

import { Button } from "@/components/ui/button";

export default function KnowledgeError({ reset }: { reset: () => void }) {
  return <main className="mx-auto w-full max-w-6xl space-y-3 p-4 md:p-8">
    <h1 className="text-2xl font-semibold">Knowledge is unavailable</h1>
    <p role="alert" className="text-muted-foreground">The page could not load. Try again to reopen it.</p>
    <Button className="min-h-11" onClick={reset}>Try again</Button>
  </main>;
}
