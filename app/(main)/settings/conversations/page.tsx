import { resolveActiveLocation } from "@/lib/auth/active-location";
import { getBusinessProfile } from "@/lib/business-profile/service";
import { businessView } from "@/lib/business-profile/view";
import { replyReadiness } from "@/lib/conversations/reply-readiness";
import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { FormButtonLink } from "@/components/form/button";
import db from "@/lib/db";
import { readReplyRules } from "@/lib/conversations/reply-guidance";
import { requireSettingsContext } from "../_components/context";
import { CrmFeatureSettingsPage } from "../_components/crm-features/page-content";
import { SettingsPage } from "../_components/settings-ui";
import { MacPermission } from "./mac-permission";
import { readMacPermission } from "./mac-permission-actions";
import { CustomerAnswerSettings } from "./customer-answer-settings";
import { ReplySettings } from "./reply-settings";

export const metadata = { title: "Conversations settings" };

export default async function Page() {
    const [{ app, access, locationId }, { actor }] = await Promise.all([requireSettingsContext(), auth()]);
    if (!locationId || access?.role !== "ADMIN" || actor) notFound();
    const active = await resolveActiveLocation();
    if (!active.user || active.role !== "ADMIN" || active.location?.id !== locationId) notFound();
    const [{ payload, version }, disabledPolicies, profile, readiness] = await Promise.all([
        readReplyRules(locationId),
        app === "estio" ? db.aiSkillPolicy.findMany({
            where: { locationId, enabled: false }, select: { skillId: true },
        }) : [],
        getBusinessProfile(locationId).catch(() => null),
        replyReadiness(locationId, active.user.id),
    ]);
    const view = businessView(profile?.profile, { name: access.locationName });
    const { tone, instructions, preferredWords, avoidedWords } = view.voice;
    const style = [instructions,
        preferredWords.length ? "Prefer: " + preferredWords.join(", ") : null,
        avoidedWords.length ? "Avoid: " + avoidedWords.join(", ") : null].filter(Boolean).join("\n").slice(0, 2000);
    return <SettingsPage title="Conversations" width="form"
        actions={<FormButtonLink href="/admin/conversations" variant="secondary">Open inbox</FormButtonLink>}>
        <ReplySettings realm={app} locationId={locationId} initial={payload} version={version}
            accountId={access.userId} readiness={readiness} inboxReadiness={readiness}
            setupProfile={profile ? { name: view.name ?? "", summary: view.summary ?? "", audience: view.audience ?? "",
                tone: tone ?? "", style, version: profile.version } : undefined}
            blockedSkills={disabledPolicies.map(policy => policy.skillId)} />
        <MacPermission key={locationId + access.userId} locationId={locationId} initial={await readMacPermission(locationId).catch(() => null)} />
        <CustomerAnswerSettings key={locationId} locationId={locationId} />
        {app === "estio" && <details className="px-1">
            <summary className="cursor-pointer py-2 text-sm font-medium text-form-body">Advanced language and automation settings</summary>
            <div className="mt-2 grid gap-3"><CrmFeatureSettingsPage section="conversations" /></div>
        </details>}
    </SettingsPage>;
}
