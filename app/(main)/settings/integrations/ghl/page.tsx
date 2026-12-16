import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { notFound } from "next/navigation";
import { FormButtonLink } from "@/components/form/button";
import { getLocationContext } from "@/lib/auth/location-context";
import { verifyUserIsLocationAdmin } from "@/lib/auth/permissions";
import { getGhlConnectionHealth, type GhlConnectionHealth } from "@/lib/ghl/connection-health";
import { isGhlIntegrationEnabled } from "@/lib/ghl/integration-gate";
import { SettingsCard, SettingsPage, SettingsRow, StateTag } from "../../_components/settings-ui";
import { formatIntegrationDate } from "../date-format";
import { GhlDisconnect } from "./ghl-disconnect";

export const metadata = { title: "GoHighLevel" };

const CRUMBS = [{ label: "Integrations", href: "/settings/integrations" }, { label: "GoHighLevel" }] as const;
const STATUS_WORDS: Record<GhlConnectionHealth["status"], string> = {
    connected: "Connected",
    broken: "Needs to be reconnected",
    unknown: "Could not be checked",
    not_connected: "Not connected",
};

export default async function GHLSettingsPage() {
    if (!isGhlIntegrationEnabled()) notFound();
    const { userId } = await auth();
    if (!userId) redirect("/sign-in");

    const location = await getLocationContext();
    if (!location?.id) {
        return <SettingsPage title="GoHighLevel" crumbs={CRUMBS} lead="Choose or create a Location before you set up GoHighLevel." />;
    }
    if (!await verifyUserIsLocationAdmin(userId, location.id)) {
        return <SettingsPage title="GoHighLevel" crumbs={CRUMBS} lead="Only Location admins can manage this connection." />;
    }

    const health = await getGhlConnectionHealth(location);
    const connected = health.status === "connected";
    const notConnected = health.status === "not_connected";
    const reconnectHref = `/api/oauth/start?proceed=true&internalLocationId=${encodeURIComponent(location.id)}&locationId=${encodeURIComponent(health.ghlLocationId || "")}&agencyId=${encodeURIComponent(health.ghlAgencyId || "")}`;
    const hasStoredIdentifiers = Boolean(health.ghlLocationId || health.ghlAgencyId);
    const problem = health.status === "broken" || health.status === "unknown";

    return (
        <SettingsPage title="GoHighLevel" crumbs={CRUMBS} lead="The connection between this Location and its GoHighLevel location.">
            <SettingsCard title="Connection" help={connected && health.remoteLocationName ? `Linked to ${health.remoteLocationName}.` : undefined}
                actions={<>
                    <StateTag on={connected} onLabel="Connected" offLabel={STATUS_WORDS[health.status]} />
                    <FormButtonLink href={reconnectHref} variant={connected ? "secondary" : "primary"}>{notConnected ? "Connect GoHighLevel" : "Reconnect"}</FormButtonLink>
                </>}>
                {problem ? <p role="alert" className="fm-set-status fm-set-status--error">{health.reason} Reconnect to fix it.</p> : null}
                <SettingsRow label="Estio location">{location.name || location.id}</SettingsRow>
                <SettingsRow label="GoHighLevel location id"><span className="font-mono text-xs">{health.ghlLocationId || "-"}</span></SettingsRow>
                {connected ? <SettingsRow label="Access expires" help="Estio renews it by itself while the connection works.">{formatIntegrationDate(health.expiresAt, { year: true })}</SettingsRow> : null}
                <SettingsRow label="Last checked">{formatIntegrationDate(health.checkedAt, { year: true })}</SettingsRow>
            </SettingsCard>

            {!notConnected ? <SettingsCard danger title="Disconnect" help="Removes Estio's GoHighLevel sign-in for this Location. Contacts, conversations, properties and sync history stay.">
                <GhlDisconnect triggerLabel="Disconnect GoHighLevel" title="Disconnect GoHighLevel?" confirmLabel="Disconnect"
                    description="Estio stops syncing with GoHighLevel for this Location. Local contacts, conversations, properties and sync history stay. You can connect again later." />
            </SettingsCard> : null}

            {notConnected && hasStoredIdentifiers ? <SettingsCard danger title="Saved GoHighLevel ids" help="Use this only if you want to remove the saved location and agency ids from this Location.">
                <GhlDisconnect mode="full_unlink" triggerLabel="Clear saved ids" title="Clear the saved ids?" confirmLabel="Clear ids"
                    description="The saved GoHighLevel location and agency ids are removed from this Location. To use GoHighLevel again you connect it from the start." />
            </SettingsCard> : null}
        </SettingsPage>
    );
}
