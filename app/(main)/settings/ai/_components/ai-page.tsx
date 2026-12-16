import type { ReactNode } from "react";
import { SettingsPage } from "../../_components/settings-ui";
import { AiTypeNav } from "./ai-type-nav";

/** The one frame for every AI settings page: title, one line of help, the AI section tabs, then the cards. */
export function AiPage({ lead, width = "form", children }: { lead: ReactNode; width?: "form" | "page" | "narrow"; children: ReactNode }) {
  return <SettingsPage title="AI" lead={lead} width={width}>
    <AiTypeNav />
    {children}
  </SettingsPage>;
}
