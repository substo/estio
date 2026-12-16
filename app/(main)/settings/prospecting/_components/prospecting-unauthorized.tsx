import { EmptyState } from "@/components/form/content";
import { SettingsPage } from "../../_components/settings-ui";

export function ProspectingUnauthorized() {
    return <SettingsPage title="Prospecting">
        <EmptyState title="No location selected">Select a location, or ask an admin for access, to manage prospecting.</EmptyState>
    </SettingsPage>;
}
