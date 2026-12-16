import { FormPage } from "@/components/form/content";

/** Shown while a Companies page loads. Quiet on purpose: a title-shaped bar and a few soft rows, announced once. */
export default function Loading() {
  return <FormPage width="page" aria-busy="true">
    <p className="fm-sr" role="status">Loading companies</p>
    <div className="fm-panel" aria-hidden="true" style={{ height: "2.4rem", width: "40%", opacity: 0.6 }} />
    {[0, 1, 2, 3].map(i => <div key={i} className="fm-panel" aria-hidden="true" style={{ height: "3.5rem", opacity: 0.55 }} />)}
  </FormPage>;
}
