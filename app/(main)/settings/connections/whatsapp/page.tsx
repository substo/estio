import { FormButtonLink } from "@/components/form/button";
import { SettingsCard, SettingsPage, SettingsRow, StateTag } from "../../_components/settings-ui";
import { getWhatsAppSettings } from "./actions";
import { getFriendlyLinkedPhoneStatus } from "./linked-phone-status";
import { WhatsAppNav } from "./whatsapp-nav";

export const metadata = { title: "WhatsApp" };

export default async function WhatsAppOverviewPage() {
    const settings = await getWhatsAppSettings(null);
    const phoneStatus = getFriendlyLinkedPhoneStatus(settings).label;
    const phoneConnected = phoneStatus === "Connected";
    const hasLegacyTwilio = Boolean(settings.twilioAccountSid || settings.twilioWhatsAppFrom || settings.hasTwilioAuthToken);

    return (
        <SettingsPage title="WhatsApp" lead="Choose how this Location sends and receives WhatsApp messages."
            crumbs={[{ label: "Connections", href: "/settings/connections" }, { label: "WhatsApp" }]}>
            <WhatsAppNav linkedOnly={settings.substo} />
            <SettingsCard title="Linked phone" help="Scan a QR code from WhatsApp on your phone. This is the easiest option for normal customer conversations, and the one we recommend."
                actions={<StateTag on={phoneConnected} onLabel="Connected" offLabel={phoneConnected ? "Connected" : phoneStatus} />}>
                <SettingsRow label="Linked phone" help="Uses a linked WhatsApp device.">
                    <FormButtonLink href="/settings/connections/whatsapp/linked-phone" variant={phoneConnected ? "secondary" : "primary"}>{phoneConnected ? "Manage connection" : "Connect phone"}</FormButtonLink>
                </SettingsRow>
            </SettingsCard>
            {!settings.substo && <><SettingsCard title="Meta business connection" help="Advanced and in beta. For approved message templates and official Meta business features. Technical setup may be needed.">
                <SettingsRow label="WhatsApp Business Cloud API" help="Uses your Meta business account.">
                    <FormButtonLink href="/settings/connections/whatsapp/meta" variant="secondary">Open advanced setup</FormButtonLink>
                </SettingsRow>
            </SettingsCard>
            <SettingsCard title="Twilio" help="Not available. This connection is not supported for new setup.">
                {hasLegacyTwilio ? <p className="fm-meta">An existing legacy configuration was found. It has not been changed.</p> : null}
                <SettingsRow label="Availability details">
                    <FormButtonLink href="/settings/connections/whatsapp/twilio" variant="ghost">View details</FormButtonLink>
                </SettingsRow>
            </SettingsCard></>}
        </SettingsPage>
    );
}
