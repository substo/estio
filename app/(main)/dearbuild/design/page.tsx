import type { Metadata } from "next";
import { notFound } from "next/navigation";
import db from "@/lib/db";
import { getAdminProject } from "@/lib/build/project-access";
import { readDesignSystem } from "@/lib/build/design-system-store";
import DesignPage from "./design-page";
import "./design-page.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "Design · DearBuild" }, robots: { index: false, follow: false } };

/** DearBuild › Design: the project's design system, with live tokens, components and screens. Platform admin only. */
export default async function BuildDesignPage() {
  const actor = await getAdminProject();
  if (!actor) notFound();
  const recorded = await readDesignSystem(db, actor.project);
  return <DesignPage recorded={recorded ? { id: recorded.id, name: recorded.name, at: recorded.at, by: recorded.by, canvas: recorded.canvas, guide: recorded.guide } : null} />;
}
