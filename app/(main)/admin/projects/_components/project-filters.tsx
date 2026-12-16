"use client";

import { useCrmRealm, useCrmVocabulary } from "../../_components/crm-realm";
import { SearchField } from "@/components/form/controls";
import { FormButton } from "@/components/form/button";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useDebouncedCallback } from "use-debounce";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { X, Check, ChevronsUpDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";

interface ProjectFiltersProps {
    developers?: string[];
}

export function ProjectFilters({ developers = [] }: ProjectFiltersProps) {
    const searchParams = useSearchParams();
    const realm = useCrmRealm();
    const vocabulary = useCrmVocabulary();
    const router = useRouter();
    const pathname = usePathname();

    const [query, setQuery] = useState(searchParams.get("q") || "");
    const [developer, setDeveloper] = useState(searchParams.get("developer") || "");
    const [hasProperties, setHasProperties] = useState(searchParams.get("hasProperties") === "true");

    const [developerOpen, setDeveloperOpen] = useState(false);

    // Sync local state with URL params
    useEffect(() => {
        setQuery(searchParams.get("q") || "");
        setDeveloper(searchParams.get("developer") || "");
        setHasProperties(searchParams.get("hasProperties") === "true");
    }, [searchParams]);

    const updateFilter = (name: string, value: string | boolean | null) => {
        const params = new URLSearchParams(searchParams.toString());

        if (value === null || value === "" || value === false) {
            params.delete(name);
        } else {
            params.set(name, String(value));
        }

        // Reset pagination if it exists
        params.delete("skip");
        params.delete("page");

        router.push(`${pathname}?${params.toString()}`);
    };

    const debouncedUpdate = useDebouncedCallback((name: string, value: string) => {
        updateFilter(name, value);
    }, 500);

    const handleQueryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = e.target.value;
        setQuery(val);
        debouncedUpdate("q", val);
    };

    const handleDeveloperSelect = (val: string) => {
        const newValue = val === developer ? "" : val;
        setDeveloper(newValue);
        updateFilter("developer", newValue);
        setDeveloperOpen(false);
    };

    const handleHasPropertiesChange = (checked: boolean) => {
        setHasProperties(checked);
        updateFilter("hasProperties", checked);
    };

    const clearFilters = () => {
        setQuery("");
        setDeveloper("");
        setHasProperties(false);
        router.push(pathname);
    };

    const hasActiveFilters = query || developer || hasProperties;

    return (
        <div className="fm-toolbar" style={{ flexWrap: "wrap" }}>
            <SearchField
                label="Search projects by name or location"
                placeholder="Search name or location"
                value={query}
                onChange={handleQueryChange}
                slashShortcut
                className="min-w-0 flex-1"
            />

            <Popover open={developerOpen} onOpenChange={setDeveloperOpen}>
                <PopoverTrigger asChild>
                    <Button
                        variant="outline"
                        role="combobox"
                        aria-expanded={developerOpen}
                        aria-label={vocabulary.projectCompany}
                        className={cn("h-10 w-full justify-between sm:w-56 font-normal", !developer && "text-muted-foreground")}
                    >
                        <span className="truncate">{developer || `Any ${vocabulary.projectCompanyLower}`}</span>
                        <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
                    </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[14rem] p-0" align="start">
                    <Command>
                        <CommandInput placeholder={`Search ${vocabulary.projectCompanyLower}`} />
                        <CommandList>
                            <CommandEmpty>No {vocabulary.projectCompanyLower} found.</CommandEmpty>
                            <CommandGroup>
                                <CommandItem value="any developer reset option" onSelect={() => handleDeveloperSelect("")} className="cursor-pointer">
                                    <Check className={cn("mr-2 h-4 w-4", !developer ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                                    Any {vocabulary.projectCompanyLower}
                                </CommandItem>
                                {developers.map((d) => (
                                    <CommandItem key={d} value={d} onSelect={() => handleDeveloperSelect(d)} className="cursor-pointer">
                                        <Check className={cn("mr-2 h-4 w-4", developer === d ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                                        {d}
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        </CommandList>
                    </Command>
                </PopoverContent>
            </Popover>

            {realm === "estio" ? (
                <label className="fm-check" style={{ alignItems: "center" }}>
                    <input type="checkbox" checked={hasProperties} onChange={(e) => handleHasPropertiesChange(e.target.checked)} />
                    <span>Has linked properties</span>
                </label>
            ) : null}

            {hasActiveFilters ? (
                <FormButton variant="ghost" onClick={clearFilters} icon={<X aria-hidden="true" />}>Clear</FormButton>
            ) : null}
        </div>
    );
}
