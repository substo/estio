import { FormPage } from "@/components/form/content";

/** Shown while the inbox loads. A soft list of rows, announced once. */
export default function Loading() {
  return <FormPage width="page" aria-busy="true">
    <p className="fm-sr" role="status">Loading conversations</p>
    {[0, 1, 2, 3, 4, 5].map(i => <div key={i} className="fm-panel" aria-hidden="true" style={{ height: "3.5rem", opacity: 0.55 }} />)}
  </FormPage>;
}
