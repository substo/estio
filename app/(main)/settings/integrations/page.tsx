import { FormButtonLink } from "@/components/form/button";
import { isGhlIntegrationEnabled } from "@/lib/ghl/integration-gate";
import { SettingsCard, SettingsPage, SettingsRow } from "../_components/settings-ui";

type IntegrationLink = { title: string; description: string; href: string; action: string };
type IntegrationGroup = { id: string; title: string; help: string; items: IntegrationLink[] };

const GHL: IntegrationLink = { title: "GoHighLevel", description: "The connection to your GoHighLevel location and its sync preferences.", href: "/settings/integrations/ghl", action: "Open" };

function groups(): IntegrationGroup[] {
    return [
        {
            id: "crm", title: "CRM and property data", help: "Systems that provide listing, lead and provider data.",
            items: [
                { title: "Old CRM", description: "Legacy CRM sign-in, imported listing links, lead email detection and schema tools.", href: "/settings/integrations/old-crm", action: "Open" },
                ...(isGhlIntegrationEnabled() ? [GHL] : []),
                { title: "Provider sync", description: "Queues of provider updates. Retry failed jobs and check alias health.", href: "/settings/integrations/provider-sync", action: "Open" },
            ],
        },
        {
            id: "messaging", title: "Messaging and workspace", help: "Channels for customer conversations, email, contacts and SMS.",
            items: [
                { title: "WhatsApp", description: "Link the WhatsApp account on your phone with a QR code, or use a Meta business connection.", href: "/settings/integrations/whatsapp", action: "Open" },
                { title: "Google Workspace", description: "Two-way sync for Contacts and Gmail.", href: "/settings/integrations/google", action: "Open" },
                { title: "Microsoft Outlook", description: "Sync email and contacts with Outlook (personal or Office 365).", href: "/settings/integrations/microsoft", action: "Open" },
                { title: "Connected devices", description: "Phones used for SMS Relay and STO Secure Delivery.", href: "/settings/integrations/sms-relay", action: "Open" },
            ],
        },
        {
            id: "ai", title: "AI services", help: "Provider keys and subscriptions. The order they run in is set in AI settings.",
            items: [
                { title: "Google Gemini", description: "The Gemini API key shared by this Location.", href: "/settings/integrations/gemini", action: "Open" },
                { title: "OpenAI API", description: "The pay-as-you-go OpenAI API key shared by this Location.", href: "/settings/integrations/openai-api", action: "Open" },
                { title: "ChatGPT subscription (Codex)", description: "A private personal subscription, or the Location connection.", href: "/settings/integrations/chatgpt-subscription", action: "Open" },
            ],
        },
    ];
}

export default function IntegrationsPage() {
    return (
        <SettingsPage title="Integrations" lead="Connect outside systems. Each one opens its own page, where you can connect, replace or disconnect it.">
            {groups().map(group => (
                <SettingsCard key={group.id} id={group.id} title={group.title} help={group.help}>
                    {group.items.map(item => (
                        <SettingsRow key={item.href} label={item.title} help={item.description}>
                            <FormButtonLink href={item.href} variant="secondary" size="sm">{item.action}<span className="fm-sr"> {item.title}</span></FormButtonLink>
                        </SettingsRow>
                    ))}
                </SettingsCard>
            ))}
        </SettingsPage>
    );
}
