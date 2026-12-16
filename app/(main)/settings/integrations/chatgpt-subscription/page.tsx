import { redirect } from "next/navigation";
import { SettingsCard, SettingsPage } from "../../_components/settings-ui";
import { resolveIntegrationMemberContext } from "../admin-context";
import { verifyUserIsLocationAdmin } from "@/lib/auth/permissions";
import db from "@/lib/db";
import { settingsService } from "@/lib/settings/service";
import { SETTINGS_DOMAINS, SETTINGS_SECRET_KEYS } from "@/lib/settings/constants";
import { ChatGptConnectionPanel } from "./chatgpt-connection-panel";

export default async function ChatGptSubscriptionPage() {
    let context: Awaited<ReturnType<typeof resolveIntegrationMemberContext>>;
    try { context = await resolveIntegrationMemberContext(); } catch { redirect("/sign-in"); }
    const user = await db.user.findUnique({ where: { clerkId: context.userId }, select: { id: true } });
    if (!user?.id) return <SettingsPage title="ChatGPT subscription (Codex)" lead="We could not find your user record. Sign out and sign in again." />;
    const [isAdmin, personal, location, hasPersonalCredential, hasLocationAccessToken, hasLocationAuthCache] = await Promise.all([
        verifyUserIsLocationAdmin(context.userId, context.locationId),
        settingsService.getDocument<any>({ scopeType: "USER", scopeId: user.id, domain: SETTINGS_DOMAINS.USER_CHATGPT_SUBSCRIPTION_INTEGRATIONS }).catch(() => null),
        settingsService.getDocument<any>({ scopeType: "LOCATION", scopeId: context.locationId, domain: SETTINGS_DOMAINS.LOCATION_INTEGRATIONS }).catch(() => null),
        settingsService.hasSecret({ scopeType: "USER", scopeId: user.id, domain: SETTINGS_DOMAINS.USER_CHATGPT_SUBSCRIPTION_INTEGRATIONS, secretKey: SETTINGS_SECRET_KEYS.CHATGPT_CODEX_AUTH_CACHE }).catch(() => false),
        settingsService.hasSecret({ scopeType: "LOCATION", scopeId: context.locationId, domain: SETTINGS_DOMAINS.LOCATION_INTEGRATIONS, secretKey: SETTINGS_SECRET_KEYS.CHATGPT_CODEX_ACCESS_TOKEN }).catch(() => false),
        settingsService.hasSecret({ scopeType: "LOCATION", scopeId: context.locationId, domain: SETTINGS_DOMAINS.LOCATION_INTEGRATIONS, secretKey: SETTINGS_SECRET_KEYS.CHATGPT_CODEX_AUTH_CACHE }).catch(() => false),
    ]);
    const locationConnection = location?.payload?.chatGptSubscription || {};
    const hasLocationCredential = hasLocationAccessToken || hasLocationAuthCache;
    return <SettingsPage title="ChatGPT subscription (Codex)" lead="Use ChatGPT subscription limits for supported AI text tasks." crumbs={[{ label: "Integrations", href: "/settings/integrations" }, { label: "ChatGPT subscription" }]}>
        <SettingsCard title="Location connection" help="One encrypted server-side ChatGPT connection used for AI requests at this Location.">
            <p className="fm-set-status" role="note">Use an account dedicated to this Location. The subscription owner stays responsible for the account and its usage. Estio encrypts the credential, never sends it to browsers, and only Location admins can replace or disconnect it.</p>
            <ChatGptConnectionPanel scope="LOCATION" canManage={isAdmin} connected={locationConnection.enabled === true && locationConnection.health === "connected" && hasLocationCredential} identity={locationConnection.identityMasked} planType={locationConnection.planType} verifiedAt={locationConnection.verifiedAt} health={locationConnection.health} usageLimits={locationConnection.usageLimits} />
            {!isAdmin && <p className="fm-meta">A Location admin manages this connection.</p>}
        </SettingsCard>
        <SettingsCard id="my-chatgpt-connection" title="My connection" help="Only used by you. It is never used for scheduled work or another person’s requests.">
            <ChatGptConnectionPanel scope="USER" canManage connected={personal?.payload?.enabled === true && personal?.payload?.health === "connected" && Boolean(personal?.payload?.verifiedAt) && hasPersonalCredential} identity={personal?.payload?.emailMasked} planType={personal?.payload?.planType} verifiedAt={personal?.payload?.verifiedAt} health={personal?.payload?.health} usageLimits={personal?.payload?.usageLimits} preferMyConnection={personal?.payload?.preferMyConnection === true} />
        </SettingsCard>
    </SettingsPage>;
}
