import { FormPage } from "@/components/form/content";

/** Shown while a Studio page loads. Quiet on purpose: a title-shaped bar and a few soft rows, announced once. */
export function StudioPageLoading({ label }: { label: string }) {
  return <FormPage width="form" aria-busy="true">
    <p className="fm-sr" role="status">{label}</p>
    <div className="fm-panel" aria-hidden="true" style={{ height: "2.4rem", width: "55%", opacity: 0.6 }} />
    {[0, 1, 2].map(i => <div key={i} className="fm-panel" aria-hidden="true" style={{ height: "4.5rem", opacity: 0.55 }} />)}
  </FormPage>;
}
