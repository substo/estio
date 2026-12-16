"use client";

import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useDebouncedCallback } from "use-debounce";
import { SearchField, SegmentedControl } from "@/components/form/controls";

const COMPANY_TYPES = [
    { label: "All types", value: "all" },
    { label: "Management", value: "Management" },
    { label: "Developer", value: "Developer" },
    { label: "Agency", value: "Agency" },
    { label: "Other", value: "Other" },
] as const;

type CompanyTypeValue = (typeof COMPANY_TYPES)[number]["value"];

/** Search and type filter on one row. Both live in the URL, so a filtered list can be shared and survives a reload. */
export function CompanyFilters() {
    const searchParams = useSearchParams();
    const router = useRouter();
    const pathname = usePathname();

    const currentType = (searchParams.get("type") || "all") as CompanyTypeValue;

    const handleSearch = useDebouncedCallback((term: string) => {
        const params = new URLSearchParams(searchParams);
        if (term) {
            params.set("q", term);
        } else {
            params.delete("q");
        }
        router.replace(`${pathname}?${params.toString()}`);
    }, 300);

    const handleTypeChange = (value: CompanyTypeValue) => {
        const params = new URLSearchParams(searchParams);
        if (value && value !== 'all') {
            params.set("type", value);
        } else {
            params.delete("type");
        }
        router.replace(`${pathname}?${params.toString()}`);
    };

    return (
        <div className="fm-toolbar flex-wrap">
            <SearchField
                label="Search companies"
                placeholder="Search companies"
                defaultValue={searchParams.get("q")?.toString()}
                onChange={(e) => handleSearch(e.target.value)}
                slashShortcut
                className="min-w-0 flex-1 md:max-w-[22rem]"
            />
            <div className="max-w-full overflow-x-auto">
                <SegmentedControl
                    label="Filter companies by type"
                    value={COMPANY_TYPES.some((t) => t.value === currentType) ? currentType : "all"}
                    onChange={handleTypeChange}
                    options={COMPANY_TYPES}
                />
            </div>
        </div>
    );
}
