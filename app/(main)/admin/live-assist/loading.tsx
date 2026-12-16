import { FormPage } from "@/components/form/content";

/** Shown while the Live Assist list loads. */
export default function Loading() {
  return <FormPage width="page" aria-busy="true">
    <p className="fm-sr" role="status">Loading Live Assist</p>
    <div className="fm-panel" aria-hidden="true" style={{ height: "2.4rem", width: "40%", opacity: 0.6 }} />
    {[0, 1, 2, 3].map(i => <div key={i} className="fm-panel" aria-hidden="true" style={{ height: "4.5rem", opacity: 0.55 }} />)}
  </FormPage>;
}
