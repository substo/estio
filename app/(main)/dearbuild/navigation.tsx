import { ArrowUpRight } from "lucide-react";
import { FormButtonLink } from "@/components/form";

export function DearBuildNavigation({ current }: { current: "Workspace" | "Design" }) {
  return <div className="fm-page-head">
    {current === "Workspace"
      ? <h1 className="fm-title fm-title--compact">DearBuild</h1>
      : <span className="fm-title fm-title--compact">DearBuild</span>}
    <nav aria-label="DearBuild" className="flex flex-wrap items-center gap-1">
      {(["Workspace", "Design"] as const).map(page => (
        <FormButtonLink key={page} size="sm" href={page === "Workspace" ? "/dearbuild" : "/dearbuild/design"}
          aria-current={page === current ? "page" : undefined} variant={page === current ? "secondary" : "ghost"}>
          {page}
        </FormButtonLink>
      ))}
      <FormButtonLink size="sm" variant="link" href="/admin/platform">
        Platform <ArrowUpRight aria-hidden className="h-4 w-4" />
      </FormButtonLink>
    </nav>
  </div>;
}
