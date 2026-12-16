import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { getTriagePreferences } from "@/lib/studio/knowledge-triage";
import { requireSettingsContext } from "../_components/context";
import { saveLocationReviewPreferences } from "./actions";
import { KnowledgeSettingsView } from "./view";

export const metadata = { title: "Knowledge settings" };

export default async function KnowledgeSettingsPage() {
  const { access, tenantHost } = await requireSettingsContext();
  if (tenantHost) notFound();
  if (!access) return null;
  const [{ actor }, preferences] = await Promise.all([auth(), getTriagePreferences(access.locationId, null)]);
  const save = canManageStudioAi(access) && !actor
    ? saveLocationReviewPreferences.bind(null, access.locationId) : undefined;
  return <KnowledgeSettingsView app={access.app} locationId={access.locationId} locationName={access.locationName}
    preferences={preferences?.location} save={save} />;
}
