import { notFound, redirect } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { SettingsCard, SettingsPage } from "../../_components/settings-ui";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { sanitizeChatGptUsageLimits } from "@/lib/ai/codex-device-auth";
import { settingsService } from "@/lib/settings/service";
import { SETTINGS_DOMAINS, SETTINGS_SECRET_KEYS } from "@/lib/settings/constants";
import { ChatGptConnectionPanel } from "./chatgpt-connection-panel";

export default async function ChatGptSubscriptionPage() {
    if ((await auth()).actor) notFound();
    const active = await resolveActiveLocation();
    if (!active.location || !active.user) redirect("/sign-in");
    const user = active.user;
    const locationId = active.location.id;
    const isAdmin = active.role === "ADMIN";
    const [personal, location, hasPersonalCredential, hasLocationAccessToken, hasLocationAuthCache] = await Promise.all([
        settingsService.getDocument<any>({ scopeType: "USER", scopeId: user.id, domain: SETTINGS_DOMAINS.USER_CHATGPT_SUBSCRIPTION_INTEGRATIONS }).catch(() => null),
        settingsService.getDocument<any>({ scopeType: "LOCATION", scopeId: locationId, domain: SETTINGS_DOMAINS.LOCATION_INTEGRATIONS }).catch(() => null),
        settingsService.hasSecret({ scopeType: "USER", scopeId: user.id, domain: SETTINGS_DOMAINS.USER_CHATGPT_SUBSCRIPTION_INTEGRATIONS, secretKey: SETTINGS_SECRET_KEYS.CHATGPT_CODEX_AUTH_CACHE }).catch(() => false),
        settingsService.hasSecret({ scopeType: "LOCATION", scopeId: locationId, domain: SETTINGS_DOMAINS.LOCATION_INTEGRATIONS, secretKey: SETTINGS_SECRET_KEYS.CHATGPT_CODEX_ACCESS_TOKEN }).catch(() => false),
        settingsService.hasSecret({ scopeType: "LOCATION", scopeId: locationId, domain: SETTINGS_DOMAINS.LOCATION_INTEGRATIONS, secretKey: SETTINGS_SECRET_KEYS.CHATGPT_CODEX_AUTH_CACHE }).catch(() => false),
    ]);
    const locationConnection = location?.payload?.chatGptSubscription || {};
    const hasLocationCredential = hasLocationAccessToken || hasLocationAuthCache;
    return <SettingsPage title="ChatGPT subscription (Codex)" lead="Use ChatGPT subscription limits for supported AI text tasks." crumbs={[{ label: "Integrations", href: "/settings/integrations" }, { label: "ChatGPT subscription" }]}>
        <SettingsCard title="Location connection" help="One encrypted server-side ChatGPT connection used for AI requests at this Location.">
            <p className="fm-set-status" role="note">Use an account dedicated to this Location. The subscription owner stays responsible for the account and its usage. Estio encrypts the credential, never sends it to browsers, and only Location admins can replace or disconnect it.</p>
            <ChatGptConnectionPanel
                scope="LOCATION"
                canManage={isAdmin}
                connected={locationConnection.enabled === true && locationConnection.health === "connected" && hasLocationCredential}
                identity={isAdmin ? locationConnection.identityMasked : undefined}
                planType={isAdmin ? locationConnection.planType : undefined}
                verifiedAt={isAdmin ? locationConnection.verifiedAt : undefined}
                health={locationConnection.health}
                usageLimits={isAdmin ? sanitizeChatGptUsageLimits(locationConnection.usageLimits) : undefined}
            />
            {!isAdmin && <p className="fm-meta">A Location admin manages this connection.</p>}
        </SettingsCard>
        <SettingsCard id="my-chatgpt-connection" title="My connection" help="Only used by you. It is never used for scheduled work or another person’s requests.">
            <ChatGptConnectionPanel scope="USER" canManage connected={personal?.payload?.enabled === true && personal?.payload?.health === "connected" && Boolean(personal?.payload?.verifiedAt) && hasPersonalCredential} identity={personal?.payload?.emailMasked} planType={personal?.payload?.planType} verifiedAt={personal?.payload?.verifiedAt} health={personal?.payload?.health} usageLimits={sanitizeChatGptUsageLimits(personal?.payload?.usageLimits)} preferMyConnection={personal?.payload?.preferMyConnection === true} />
        </SettingsCard>
    </SettingsPage>;
}
