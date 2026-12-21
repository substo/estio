"use client";

import { differences, type LibraryCheck } from "@/lib/build/library-check-api";

const labels = {
  source: "Duplicate video URL", notes: "Human notes", retry: "Retry with the same request ID",
};
const description = {
  reuse: "Reuse the source", separate: "Create a separate source",
  retained: "Keep the notes", changed: "Change the stored result", unchanged: "No change", unspecified: "Not specified",
};
const observed = {
  reuse: "Reused the source", separate: "Created a separate source",
  retained: "Kept the notes", changed: "Changed", unchanged: "No change",
};

export function LibrarySample({ check }: { check: LibraryCheck }) {
  const conflicts = differences(check);
  const edition = check.edition === "estio" ? "Estio" : "Substo";
  return <section aria-label="Library import check"
    className="my-2 min-w-0 space-y-1.5 rounded-lg border border-form-line bg-form-surface p-3 text-sm [overflow-wrap:anywhere]">
    <p className="font-semibold">{conflicts.length
      ? "Differs from the rule · " + conflicts.map(key => labels[key]).join(", ")
      : "Matches the specified criteria"}</p>
    <p className="text-xs text-form-muted">{edition} · Library import check ·{" "}
      <time dateTime={check.checkedAt}>{new Date(check.checkedAt).toLocaleString()}</time></p>
    <details>
      <summary className="cursor-pointer rounded py-1 font-medium text-form-accent focus-visible:outline">
        Compare rule and result
      </summary>
      <dl className="divide-y divide-form-line">
        {(["source","notes","retry"] as const).map(key => (
          <div key={key} className="py-2">
            <dt className="font-medium">{labels[key]}</dt>
            <dd>Rule · {description[check.criteria[key]]}</dd>
            <dd className={conflicts.includes(key) ? "font-semibold" : undefined}>
              Result · {observed[check.observed[key]]}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-form-muted">Release {check.release.slice(0,12)} · Test {check.test.slice(0,12)}</p>
      <p className="mt-1 text-xs text-form-muted">One sample from this release. Later behavior can differ.</p>
    </details>
  </section>;
}
