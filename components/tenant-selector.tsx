"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { FormButton } from "@/components/form/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type TenantOption = { id: string; name: string | null };

/** Presentation shared by CRM and Studio. The server always authorizes selection. */
export function TenantSelector({ activeLocationId, locations, noun, onSelect }: {
  activeLocationId: string | null;
  locations: TenantOption[];
  noun: "location" | "brand";
  onSelect: (locationId: string) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const name = locations.find((item) => item.id === activeLocationId)?.name?.trim() || `Unnamed ${noun}`;
  if (!locations.length) return <span className="block truncate text-form-control text-form-muted">No {noun} access</span>;
  if (locations.length === 1 && activeLocationId === locations[0].id) return <span title={name} className="block min-w-0 truncate px-2 text-form-control font-semibold text-form-ink">{name}</span>;
  async function select(id: string) {
    if (pending || id === activeLocationId) return;
    setPending(true); setError("");
    try { await onSelect(id); }
    catch (reason) { setError(reason instanceof Error ? reason.message : `Could not change ${noun}.`); setPending(false); }
  }
  return <div className="min-w-0">
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <FormButton variant="ghost" aria-label={`Switch ${noun}`} loading={pending} className="w-full min-w-0 max-w-[11rem] gap-1.5 max-sm:!px-1 sm:max-w-[16rem]">
          <span className="min-w-0 truncate font-semibold" title={name}>{activeLocationId ? name : `Choose a ${noun}`}</span>
          <ChevronDown aria-hidden="true" />
        </FormButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[14rem] max-w-[calc(100vw-1.5rem)]">
        <DropdownMenuRadioGroup value={activeLocationId ?? ""} onValueChange={select}>
          {locations.map((location) => <DropdownMenuRadioItem key={location.id} value={location.id} disabled={pending} className="min-h-10">
            <span className="truncate">{location.name?.trim() || `Unnamed ${noun}`}</span>
          </DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
    {error ? <p role="alert" aria-live="assertive" className="fm-note max-w-64">{error}</p> : null}
  </div>;
}
