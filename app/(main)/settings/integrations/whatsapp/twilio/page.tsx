import { FormButtonLink } from "@/components/form/button";
import { SettingsCard, SettingsPage } from "../../../_components/settings-ui";
import { getWhatsAppSettings } from "../actions";
import { WhatsAppNav } from "../whatsapp-nav";

export const metadata = { title: "Twilio WhatsApp" };

export default async function TwilioUnavailablePage() {
    const settings = await getWhatsAppSettings(null);
    const hasLegacyConfiguration = Boolean(settings.twilioAccountSid || settings.twilioWhatsAppFrom || settings.hasTwilioAuthToken);

    return (
        <SettingsPage title="Twilio is not currently available" lead="Twilio is a legacy, experimental connection. It is not supported for new setup."
            crumbs={[{ label: "Integrations", href: "/settings/integrations" }, { label: "WhatsApp", href: "/settings/integrations/whatsapp" }, { label: "Twilio" }]}>
            <WhatsAppNav />
            {hasLegacyConfiguration ? <SettingsCard title="Existing legacy configuration detected" help="Your saved Twilio configuration has not been changed. Opening this page did not activate, clear or update any credential." /> : null}
            <SettingsCard title="Use the supported connection" help="The linked phone supports normal customer conversations and is the recommended setup.">
                <div><FormButtonLink href="/settings/integrations/whatsapp/linked-phone" variant="primary">Connect your WhatsApp phone</FormButtonLink></div>
            </SettingsCard>
        </SettingsPage>
    );
}
