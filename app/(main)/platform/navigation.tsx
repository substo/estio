"use client";

import { ArrowLeft, Boxes, ChevronRight, DatabaseBackup, HeartPulse, LayoutDashboard, Mail, Menu, Settings2, ShieldCheck, UserRoundCheck, type LucideIcon } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { lastProductKey } from "@/components/app-shell/last-product";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

const root = "/platform";
type PlatformPage = {
  label: string;
  path: string;
  icon: LucideIcon;
  filter?: "app" | "realm" | "edition";
};
const groups: { title: string; items: PlatformPage[] }[] = [
  { title: "", items: [
    { label: "Overview", path: root, icon: LayoutDashboard, filter: "edition" },
  ] },
  { title: "Access", items: [
    { label: "Access requests", path: root + "/access", icon: UserRoundCheck, filter: "realm" },
    { label: "Access settings", path: root + "/access/settings", icon: Settings2, filter: "app" },
    { label: "Email & notifications", path: root + "/notifications", icon: Mail, filter: "app" },
  ] },
  { title: "Operations", items: [
    { label: "System Health", path: root + "/health", icon: HeartPulse },
    { label: "Backups & recovery", path: root + "/backups", icon: DatabaseBackup },
  ] },
  { title: "Development", items: [
    { label: "DearBuild", path: "/dearbuild", icon: Boxes },
  ] },
];
const pages = groups.flatMap(group => group.items);
const row = "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-form-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-form-accent";

export function PlatformNavigation() {
  const pathname = usePathname().replace(/\/$/, "");
  const params = useSearchParams();
  const current = pages.find(page => page.path === pathname);
  const filters = current?.filter ? params.getAll(current.filter) : [];
  const filter = filters.length === 1 ? filters[0] : null;
  const edition = filter === "estio" || filter === "substo" ? filter : null;
  const [back, setBack] = useState("/admin");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(lastProductKey) === "studio") setBack("/studio");
    } catch { /* Storage is optional. */ }
    const desktop = matchMedia("(min-width: 1024px)");
    const close = () => setOpen(false);
    desktop.addEventListener("change", close);
    window.addEventListener("pageshow", close);
    return () => {
      desktop.removeEventListener("change", close);
      window.removeEventListener("pageshow", close);
    };
  }, []);
  useEffect(() => setOpen(false), [pathname]);

  const closeMenu = () => setOpen(false);
  const links = <nav aria-label="Platform" className="space-y-5">
    <a className={row + " text-form-muted"} href={back} onClick={closeMenu}><ArrowLeft size={17} aria-hidden />Back to app</a>
    {groups.map(group => <div key={group.title} className="space-y-1">
      {group.title && <p className="px-3 pb-1 text-xs font-medium text-form-muted">{group.title}</p>}
      {group.items.map(({ label, path, icon: Icon, filter }) => {
        // Only carry an explicit edition. Never copy a search, Location, account or action result.
        const href = edition && filter ? path + "?" + filter + "=" + edition : path;
        return <a key={path} href={href} onClick={closeMenu} aria-current={current?.path === path ? "page" : undefined}
          className={row + " aria-[current=page]:bg-form-ink aria-[current=page]:text-form-surface"}>
          <Icon aria-hidden size={17} className="shrink-0" />{label}
        </a>;
      })}
    </div>)}
  </nav>;
  const title = <span className="flex items-center gap-2 text-base font-semibold"><ShieldCheck aria-hidden size={20} />Platform</span>;
  return <>
    <aside className="sticky top-0 hidden h-dvh overflow-y-auto border-r border-form-line bg-form-surface px-3 py-5 lg:block">
      <div className="mb-3 px-3">{title}</div>
      {links}
    </aside>
    <div className="flex min-h-14 items-center border-b border-form-line bg-form-surface px-3 lg:hidden">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold hover:bg-form-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-form-accent">
          <Menu size={19} aria-hidden />Platform menu
        </SheetTrigger>
        <ChevronRight className="mx-1 shrink-0 text-form-muted" size={14} aria-hidden />
        <span className="truncate text-sm text-form-muted">{current?.label}</span>
        <SheetContent side="left" aria-describedby={undefined} className="w-[min(90vw,18rem)] overflow-y-auto bg-form-surface px-3 text-form-ink">
          <SheetTitle className="mb-3 px-3">{title}</SheetTitle>
          {links}
        </SheetContent>
      </Sheet>
    </div>
  </>;
}
