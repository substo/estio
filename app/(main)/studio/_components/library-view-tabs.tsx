import Link from "next/link";
import { libraryHref } from "@/lib/studio/library-presentation";

export type LibraryView = "sources" | "trends" | "channels";

/**
 * The Library view tabs: Imported, Trends (only when the server kill switch makes Trends available for the Location) and Watched channels.
 * `platform` and `showArchived` carry over for the saved-source views only. Trends keeps its own filters in its own address.
 */
export function libraryViewTabs(trendsAvailable: boolean): { value: LibraryView; label: string }[] {
  return [
    { value: "sources", label: "Imported" },
    ...(trendsAvailable ? [{ value: "trends" as const, label: "Trends" }] : []),
    { value: "channels", label: "Watched channels" },
  ];
}
export function libraryViewHref(view: LibraryView, platform = "", showArchived = false) {
  return view === "trends" ? "/studio/library?view=trends" : libraryHref(view, platform, 0, showArchived);
}

export function LibraryViewTabs({ active, trendsAvailable, platform = "", showArchived = false }: { active: LibraryView; trendsAvailable: boolean; platform?: string; showArchived?: boolean }) {
  return <nav aria-label="Library views" className="fm-tabs">
    {libraryViewTabs(trendsAvailable).map(tab => <Link key={tab.value} href={libraryViewHref(tab.value, tab.value === "sources" || tab.value === "channels" ? platform : "", showArchived)}
      prefetch={active === "trends" ? false : undefined} aria-current={active === tab.value ? "page" : undefined} className="fm-tab">{tab.label}</Link>)}
  </nav>;
}
