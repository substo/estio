import { subjectHref } from "@/lib/studio/knowledge-screens-presenter";
import { LevelLink } from "./reading-level";

export type CategoryChip = { key: string; label: string; count: number };

/**
 * The subject's AI categories as filter chips. A chip filters the current topic branch, the selected chip clears itself, and a
 * link to a category the branch no longer has offers Clear filter. Choosing or clearing a category returns to the first page.
 */
export function CategoryChips({ subjectId, topic, categories, selected }: {
  subjectId: string; topic: string; categories: CategoryChip[]; selected?: string;
}) {
  const current = categories.find(item => item.key === selected);
  if (!selected && !(categories.length > 1 && categories.some(item => item.count > 1))) return null;
  return <nav className="flex flex-wrap gap-1.5" aria-label="Takeaway categories">
    <LevelLink className="studio-chip" href={subjectHref(subjectId, topic)} aria-current={selected ? undefined : "true"}>All</LevelLink>
    {categories.map(item => <LevelLink className="studio-chip" key={item.key}
      href={subjectHref(subjectId, topic, undefined, 0, selected === item.key ? undefined : item.key)}
      aria-current={selected === item.key ? "true" : undefined}
      aria-label={selected === item.key ? `Clear ${item.label} filter, ${item.count} takeaways` : undefined}>
      {item.label} <span>{item.count}</span>{selected === item.key ? <span aria-hidden="true">×</span> : null}
    </LevelLink>)}
    {selected && !current && <LevelLink className="studio-chip" href={subjectHref(subjectId, topic)}>Clear filter</LevelLink>}
  </nav>;
}
