import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { FormButtonLink } from "@/components/form/button";
import { readReplyRules } from "@/lib/conversations/reply-guidance";
import { requireSettingsContext } from "../_components/context";
import { CrmFeatureSettingsPage } from "../_components/crm-features/page-content";
import { SettingsPage } from "../_components/settings-ui";
import { ReplySettings } from "./reply-settings";

export const metadata = { title: "Conversations settings" };

export default async function Page() {
    const [{ app, access, locationId }, { actor }] = await Promise.all([requireSettingsContext(), auth()]);
    if (!locationId || access?.role !== "ADMIN" || actor) notFound();
    const { payload, version } = await readReplyRules(locationId);
    return <SettingsPage title="Conversations" width="form"
        lead={app === "estio" ? "Guide your team’s replies to property enquiries." : "Guide the replies your team reviews and shares."}
        actions={<FormButtonLink href="/admin/conversations" variant="secondary">Open inbox</FormButtonLink>}>
        <ReplySettings realm={app} locationId={locationId} initial={payload} version={version} />
        {app === "estio" && <CrmFeatureSettingsPage section="conversations" />}
    </SettingsPage>;
}
