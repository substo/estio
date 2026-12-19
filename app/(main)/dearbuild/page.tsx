import { reviewDocument } from "@/app/(main)/_review/document";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDearBuildAdminContext } from "@/lib/build/access";
import BuildWorkspace from "./workspace";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "DearBuild" }, robots: { index: false, follow: false } };

export default async function DearBuildPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!await getDearBuildAdminContext()) notFound();
  const entry = await reviewDocument({ path: "/dearbuild", searchParams: await searchParams });
  return entry ? <BuildWorkspace>{entry}</BuildWorkspace> : <BuildWorkspace />;
}
