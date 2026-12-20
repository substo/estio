import { ArrowRight, BriefcaseBusiness, ChevronRight, Clapperboard, Globe, PanelTop, Workflow } from "lucide-react";
import { FormButton } from "@/components/form";
import { scopeName } from "./memory-citation";
import type { LookupProduct } from "./owner-lookup-read";

const areaIcons = {
  CRM: BriefcaseBusiness,
  Studio: Clapperboard,
  Website: Globe,
  Platform: PanelTop,
} satisfies Record<LookupProduct["primaryArea"], typeof Globe>;

type Row = { item: LookupProduct; nameMatch: boolean };
const homeRows = 3;

export function OwnerProductMap({ rows, selected, compact, select, registerRow, showArea }: {
  rows: Row[];
  selected?: LookupProduct;
  compact: boolean;
  select: (item: LookupProduct) => void;
  registerRow: (id: string, element: HTMLButtonElement | null) => void;
  showArea: (area: LookupProduct["primaryArea"]) => void;
}) {
  const groups = new Map<LookupProduct["primaryArea"], Row[]>();
  for (const row of rows) {
    const area = row.item.primaryArea;
    const group = groups.get(area);
    if (group) group.push(row);
    else groups.set(area, [row]);
  }

  return <div role="region" aria-label="Confirmed products" className="grid items-start gap-3 md:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]">
    {[...groups.entries()].map(([area, entries]) => {
      const Icon = areaIcons[area];
      const shown = compact ? entries.slice(0, homeRows) : entries;
      return <section key={area} aria-labelledby={`owner-product-${area}`}
        className="min-w-0 rounded-form-block border border-form-line bg-form-surface">
        <header className="flex items-center gap-2.5 border-b border-form-line px-3 py-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-form-tile-blue text-form-accent">
            <Icon className="size-4" aria-hidden="true" />
          </span>
          <h3 id={`owner-product-${area}`} tabIndex={-1} className="min-w-0 flex-1 text-sm font-semibold">{area}</h3>
          <span className="rounded-form-pill bg-form-soft px-2 py-0.5 text-xs tabular-nums text-form-muted">
            {entries.length}<span className="sr-only"> {entries.length === 1 ? "record" : "records"}</span>
          </span>
        </header>
        <ul className="divide-y divide-form-line">
          {shown.map(({ item, nameMatch }) => <li key={item.id}>
            <button type="button" ref={element => registerRow(item.id, element)}
              aria-expanded={selected === item} aria-controls={selected === item ? "lookup-product-details" : undefined}
              onClick={() => select(item)}
              className="flex min-h-12 w-full items-center gap-2 rounded-form-chip px-3 py-2 text-left text-sm hover:bg-form-soft focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-form-accent data-[match=true]:bg-form-soft aria-expanded:bg-form-tile-blue"
              data-match={nameMatch || undefined}>
              {item.kind === "process" && <Workflow className="size-3.5 shrink-0 text-form-muted" aria-hidden="true" />}
              <span className="min-w-0 flex-1">
                <span className="block font-medium leading-snug">{item.name}</span>
                <span className="block text-xs capitalize text-form-muted">
                  <span className="sr-only">{area} · </span>{scopeName[item.app]} · {item.kind}
                </span>
                {nameMatch && <span className="block text-xs text-form-muted">ID {item.id}</span>}
              </span>
              <ChevronRight className="size-4 shrink-0 text-form-muted" aria-hidden="true" />
            </button>
          </li>)}
        </ul>
        {shown.length < entries.length && <div className="border-t border-form-line p-1">
          <FormButton size="sm" variant="ghost" className="min-h-11 w-full !justify-between !px-2.5"
            aria-label={`View all ${entries.length} ${area} records`} onClick={() => showArea(area)}>
            View all {entries.length}<ArrowRight className="size-4" aria-hidden="true" />
          </FormButton>
        </div>}
      </section>;
    })}
  </div>;
}
