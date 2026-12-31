"use client";
import { BudgetForm } from "./key-budget-forms";
import { LocationAiSettingsView, type LocationAiSettingsProps } from "./location-ai-settings-view";

export type { AiSettingsLinks, LocationAiSettingsProps } from "./location-ai-settings-view";

/**
 * The one Location AI settings screen for Estio CRM and Studio (mounted at /settings/ai). Route-agnostic: load props with
 * `loadLocationAiSettings(locationId, links)` from ./load and render inside any shell.
 */
export function LocationAiSettings(props: LocationAiSettingsProps) {
  return <LocationAiSettingsView key={props.locationId} {...props}
    budgetForm={props.routing.budget ? <BudgetForm locationId={props.locationId} budget={props.routing.budget} /> : null} />;
}
