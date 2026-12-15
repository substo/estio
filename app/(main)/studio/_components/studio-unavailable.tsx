import Link from "next/link";
import { CloudOff } from "lucide-react";
import { formButtonClass } from "@/components/form/button";

/** The one Studio state shown, inside the app shell, while Studio's database provider is restricted. */
export function StudioUnavailable() {
  return (
    <main className="fm-page fm-width-narrow">
      <header style={{ display: "grid", gap: "0.5rem" }}>
        <p className="fm-meta">Studio</p>
        <h1 className="fm-title fm-title--compact">Studio is temporarily unavailable</h1>
      </header>
      <section className="fm-panel" role="status" style={{ gap: "0.5rem", padding: "1.25rem" }}>
        <p className="fm-h4" style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}><CloudOff aria-hidden="true" style={{ width: "1.1rem", height: "1.1rem" }} />Your Studio content is safe</p>
        <p className="fm-body">Studio can&apos;t reach its database right now, so research, content and jobs are paused. Nothing has been lost. The CRM keeps working as usual. Please try Studio again later.</p>
      </section>
      <div><Link href="/admin" className={formButtonClass({ variant: "primary" })}>Go to the CRM</Link></div>
    </main>
  );
}
