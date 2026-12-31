import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { FormButtonLink } from "@/components/form/button";
import db from "@/lib/db";
import { readReplyRules } from "@/lib/conversations/reply-guidance";
import { requireSettingsContext } from "../_components/context";
import { CrmFeatureSettingsPage } from "../_components/crm-features/page-content";
import { SettingsPage } from "../_components/settings-ui";
import { ReplySettings } from "./reply-settings";

export const metadata = { title: "Conversations settings" };

export default async function Page() {
    const [{ app, access, locationId }, { actor }] = await Promise.all([requireSettingsContext(), auth()]);
    if (!locationId || access?.role !== "ADMIN" || actor) notFound();
    const [{ payload, version }, disabledPolicies] = await Promise.all([
        readReplyRules(locationId),
        app === "estio" ? db.aiSkillPolicy.findMany({
            where: { locationId, enabled: false }, select: { skillId: true },
        }) : [],
    ]);
    return <SettingsPage title="Conversations" width="form"
        actions={<FormButtonLink href="/admin/conversations" variant="secondary">Open inbox</FormButtonLink>}>
        <ReplySettings realm={app} locationId={locationId} initial={payload} version={version}
            blockedSkills={disabledPolicies.map(policy => policy.skillId)} />
        {app === "estio" && <details className="px-1">
            <summary className="cursor-pointer py-2 text-sm font-medium text-form-body">Advanced language and automation settings</summary>
            <div className="mt-2 grid gap-3"><CrmFeatureSettingsPage section="conversations" /></div>
        </details>}
    </SettingsPage>;
}
