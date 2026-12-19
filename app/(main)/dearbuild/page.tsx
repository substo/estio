import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDearBuildAdminContext } from "@/lib/build/access";
import BuildWorkspace from "./workspace";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "DearBuild" }, robots: { index: false, follow: false } };

export default async function DearBuildPage() {
  if (!await getDearBuildAdminContext()) notFound();
  return <BuildWorkspace />;
}
