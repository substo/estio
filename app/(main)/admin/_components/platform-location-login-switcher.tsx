"use client";

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { FormButton } from "@/components/form/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { PlatformLocationLoginOption } from "@/lib/auth/platform-location-options";

/** The "View as" value for the platform administrator themselves. */
const ME = "me";

export function PlatformLocationLoginSwitcher({
  activeLocationId,
  locations,
  product = "crm",
  inSettings,
}: {
  activeLocationId: string;
  locations: PlatformLocationLoginOption[];
  product?: "crm" | "studio";
  inSettings?: boolean;
}) {
  const [selectedLocationId, setSelectedLocationId] = useState(activeLocationId);
  const selectedLocation = useMemo(
    () => locations.find((location) => location.id === selectedLocationId) || locations[0],
    [locations, selectedLocationId],
  );
  const [viewAs, setViewAs] = useState(ME);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const isMember = Boolean(selectedLocation?.members.some((member) => !member.canImpersonate));
  const meLabel = isMember ? "Me" : "Me (platform administrator)";
  const impersonatable = selectedLocation?.isPlatformMaster ? [] : selectedLocation?.members.filter((member) => member.canImpersonate) ?? [];
  const viewAsMember = impersonatable.find((member) => member.id === viewAs);
  const viewAsLabel = viewAsMember?.name || meLabel;

  function pickLocation(locationId: string) {
    setSelectedLocationId(locationId);
    setViewAs(ME);
    setError("");
  }

  async function open() {
    if (!selectedLocation) return;
    setBusy(true);
    setError("");
    try {
      if (viewAsMember) {
        const response = await fetch("/api/platform/impersonation/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetUserId: viewAsMember.id, locationId: selectedLocation.id, product }),
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.launchUrl) throw new Error(result?.error || "Unable to log in as this user.");
        window.location.assign(result.launchUrl);
        return;
      }
      const response = await fetch("/api/active-location", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locationId: selectedLocation.id }),
      });
      if (!response.ok) throw new Error("Could not open this location.");
      window.location.assign(inSettings ? "/settings" : "/admin");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open this location.");
      setBusy(false);
    }
  }

  const activeName = locations.find((location) => location.id === activeLocationId)?.name || "Unnamed location";
  if (locations.length <= 1) return <span className="block truncate text-sm font-medium" title={activeName}>{activeName}</span>;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1 sm:gap-2 lg:flex-nowrap">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <FormButton variant="ghost" aria-label="Switch location" disabled={busy} className="!shrink min-w-0 max-w-[10rem] gap-1.5 max-sm:!px-1 sm:max-w-[16rem]">
            <span className="max-w-[12rem] truncate" title={selectedLocation?.name || activeName}>{selectedLocation?.name || activeName}</span>
            <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
          </FormButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-[14rem] max-w-[calc(100vw-1.5rem)]">
          <DropdownMenuRadioGroup value={selectedLocation?.id || ""} onValueChange={pickLocation}>
            {locations.map((location) => (
              <DropdownMenuRadioItem key={location.id} value={location.id} disabled={busy} className="min-h-10">
                <span className="truncate">{location.name || "Unnamed location"}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      {selectedLocation && selectedLocation.id !== activeLocationId ? (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <FormButton variant="surface" size="sm" aria-label="View as" disabled={busy} className="!shrink min-w-0 max-w-[8rem] gap-1 max-sm:!px-1 sm:max-w-[15rem]">
                <span className="max-w-[12rem] truncate" title={viewAsLabel}>View as: {viewAsLabel}</span>
                <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
              </FormButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-[15rem] max-w-[calc(100vw-1.5rem)]">
              <DropdownMenuRadioGroup value={viewAs} onValueChange={setViewAs}>
                <DropdownMenuRadioItem value={ME} disabled={busy} className="min-h-10">{meLabel}</DropdownMenuRadioItem>
                {impersonatable.map((member) => (
                  <DropdownMenuRadioItem key={member.id} value={member.id} disabled={busy} className="min-h-10">
                    <span className="min-w-0">
                      <span className="block truncate">{member.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">{member.email}</span>
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <FormButton variant="primary" size="sm" onClick={open} loading={busy} className="shrink-0 max-sm:!px-1">Open</FormButton>
        </>
      ) : null}
      {error ? <p role="alert" aria-live="assertive" className="max-w-[12rem] text-xs text-form-danger">{error}</p> : null}
    </div>
  );
}
