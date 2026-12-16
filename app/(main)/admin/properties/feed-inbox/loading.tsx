import { FormPage } from "@/components/form/content";

/** Shown while the property list loads: a title-shaped bar, a toolbar bar and soft cards, announced once. */
export default function Loading() {
  return <FormPage width="page" aria-busy="true">
    <p className="fm-sr" role="status">Loading the feed inbox</p>
    <div className="fm-panel" aria-hidden="true" style={{ height: "2.4rem", width: "40%", opacity: 0.6 }} />
    <div className="fm-panel" aria-hidden="true" style={{ height: "2.5rem", opacity: 0.5 }} />
    <div className="fm-property-grid" aria-hidden="true">
      {[0, 1, 2, 3, 4, 5].map(i => <div key={i} className="fm-panel" style={{ height: "17rem", opacity: 0.5 }} />)}
    </div>
  </FormPage>;
}
