import "@/app/(main)/studio/_components/studio-pages.css";
import { studioRouteParams } from "@/lib/studio/route-context";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell/app-shell";
import { getKnowledgeErasureOwner, getStudioErasureBrowserScope } from "@/lib/studio/knowledge-erasure";
import { KnowledgeErasureBrowser } from "../_components/knowledge-erasure-browser";
import { getStudioShellData } from "../_components/studio-shell-data";

export default async function StudioLocationLayout({ params, children }: { params: Promise<{  }>; children: ReactNode }) {
  const { locationId } = await studioRouteParams(params);
  const [shell, scope, owner] = await Promise.all([
    getStudioShellData({ locationId }), getStudioErasureBrowserScope(locationId), getKnowledgeErasureOwner(locationId),
  ]);
  if (!shell || !scope) notFound();
  return <AppShell product="studio" {...shell} key={locationId}><KnowledgeErasureBrowser key={scope.account + scope.epoch} scope={scope} owner={Boolean(owner)}>
    <div className="studio-pages">{children}</div>
  </KnowledgeErasureBrowser></AppShell>;
}
