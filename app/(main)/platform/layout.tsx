import { FormScope } from "@/components/form/scope";
import { PlatformNavigation } from "./navigation";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";

export default async function AdminPlatformLayout({ children }: { children: ReactNode }) {
  if (!(await getPlatformAdminContext())) notFound();
  return <FormScope className="min-h-dvh bg-form-soft text-form-ink lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
    <PlatformNavigation />
    <div className="min-w-0 [&_.fm-crumbs]:flex-wrap">{children}</div>
  </FormScope>;
}
