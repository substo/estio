import { Settings } from "lucide-react";
import { FormButtonLink } from "@/components/form/button";

export function WebsiteSettingsLink() {
  // Keep the content screen and its unsaved edits open.
  return <FormButtonLink href="/settings/website" target="_blank" rel="noopener noreferrer"
    aria-label="Website settings" title="Website settings (opens in a new tab)" size="icon-sm" variant="surface">
    <Settings aria-hidden="true" />
  </FormButtonLink>;
}
