import type { Metadata } from "next";
import { AlertTriangle, BadgeCheck, Clock3, KeyRound, MessageSquareText, Phone, ShieldCheck, WifiOff, Zap, type LucideIcon } from "lucide-react";
import PageWrapper from "@/components/wrapper/page-wrapper";
import { FormScope } from "@/components/form";
import { FormButtonLink } from "@/components/form/button";

export const metadata: Metadata = {
    title: "SIM Relay | Estio",
    description: "Send and receive CRM SMS through your own Android SIM card instead of paying per-message gateway fees.",
};

const setupSteps = [
    { title: "Sign in to Estio", text: "Open Estio and choose your Location." },
    { title: "Open SIM Relay settings", text: "Go to Settings, then Integrations, then SIM Relay." },
    { title: "Download the Android app", text: "Download the Estio SIM Relay app from that settings page. It is only available after you sign in." },
    { title: "Prepare the phone", text: "Use a physical Android phone with an active SIM, an SMS allowance, mobile signal and an internet connection." },
    { title: "Pair the phone", text: "Choose Pair device. Scan the QR code, or type the pairing code in the Android app." },
    { title: "Allow SMS", text: "Allow the app to send and receive SMS, and keep its foreground service running." },
    { title: "Turn on SIM Relay", text: "Turn on SIM Relay for the Location once the phone shows as connected." },
    { title: "Send a test", text: "Open a conversation, choose Android SMS, send a test message and check that the reply appears in Estio." },
];

const valueCards: { title: string; text: string; icon: LucideIcon }[] = [
    { title: "Lower gateway costs", text: "Your carrier or SIM plan sends the SMS, instead of a gateway that charges for every message.", icon: Zap },
    { title: "A number clients know", text: "Replies come from the real phone number your clients already recognise.", icon: Phone },
    { title: "Works inside Conversations", text: "Agents choose Android SMS, send replies and see incoming texts in the same Estio thread.", icon: MessageSquareText },
    { title: "Built to avoid lost messages", text: "An outbox queue, delivery updates and device status help you see what was sent.", icon: ShieldCheck },
    { title: "See the real SMS count", text: "Long messages, emoji and curly quotes can split one text into several billable parts. Estio shows the count before you send.", icon: BadgeCheck },
];

const trustItems: { title: string; text: string; icon: LucideIcon }[] = [
    { title: "Pairing codes expire", text: "Each phone is linked with a short-lived QR or manual code.", icon: Clock3 },
    { title: "Device token after pairing", text: "The Android app gets its device token only after pairing succeeds.", icon: KeyRound },
    { title: "Signed incoming messages", text: "Incoming SMS webhooks can be checked with the relay secret you set.", icon: BadgeCheck },
    { title: "Offline-safe queue", text: "If the phone is offline, messages stay pending. They do not disappear.", icon: WifiOff },
];

const faqs = [
    { question: "Does SIM Relay replace an SMS gateway?", answer: "For supported SMS workflows in Estio, yes. You send through your own Android SIM instead of a gateway number." },
    { question: "Can I use an iPhone?", answer: "No. SIM Relay uses the Estio Android app and needs an Android phone." },
    { question: "Can I use an emulator?", answer: "No. The relay needs a physical phone with a real SIM, because an emulator cannot send carrier SMS." },
    { question: "What happens if the phone is offline?", answer: "Estio keeps outgoing messages queued or pending, and shows the phone's connection status on the settings page." },
    { question: "Can I use more than one phone?", answer: "SIM Relay lets you manage paired devices. Check the settings page for what your account supports." },
    { question: "Is it good for bulk marketing?", answer: "It suits local follow-up and steady agency messaging, not mass sending. Consent, opt-out, carrier rules and local SMS law still apply." },
    { question: "Why does Estio show SMS parts?", answer: "Carriers often charge per part. Long texts and special characters add parts. Estio shows the estimate before you send, so you can shorten the text when cost matters." },
];

export default function SimRelayPage() {
    return (
        <FormScope>
            <PageWrapper>
                <div className="flex w-full flex-col items-stretch">
                    <section className="fm-page items-center justify-items-center py-16 text-center sm:py-20" aria-labelledby="sim-title">
                        <h1 id="sim-title" className="fm-title max-w-[18ch]">SIM Relay</h1>
                        <p className="fm-lead mx-auto text-center">
                            Use a real Android phone and SIM card as your Estio SMS channel. Send and receive texts from your CRM without per-message gateway fees.
                        </p>
                        <FormButtonLink variant="primary" href="/settings/integrations/sms-relay">Set up SIM Relay</FormButtonLink>
                    </section>

                    <section className="fm-page" aria-labelledby="sim-why">
                        <h2 id="sim-why" className="fm-h2">Why teams use it</h2>
                        <ul className="grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
                            {valueCards.map(({ title, text, icon: Icon }) => (
                                <li key={title}><div className="fm-tile" style={{ height: "100%" }}>
                                    <span className="fm-row-symbol" aria-hidden="true"><Icon /></span>
                                    <h3 className="fm-h3">{title}</h3>
                                    <p className="fm-body">{text}</p>
                                </div></li>
                            ))}
                        </ul>
                    </section>

                    <section className="fm-page" aria-labelledby="sim-cost">
                        <h2 id="sim-cost" className="fm-h2">When it saves money</h2>
                        <p className="fm-lead">
                            Gateway prices differ by country, carrier and number type. SIM Relay fits teams with steady local SMS volume, where a carrier bundle or unlimited SMS plan costs less than gateway billing. Compare the prices that apply to you.
                        </p>
                        <p className="fm-lead">
                            A text can look like one message to a client but count as several billable parts. In Android SMS mode Estio previews the part count before sending, such as 1 SMS part or 2 SMS parts. Long messages still send as normal, and the full text stays as one message in the conversation.
                        </p>
                    </section>

                    <section className="fm-page" aria-labelledby="sim-setup">
                        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.75rem" }}>
                            <h2 id="sim-setup" className="fm-h2">How to set it up</h2>
                            <FormButtonLink variant="surface" href="/settings/integrations/sms-relay">Open the settings page</FormButtonLink>
                        </div>
                        <ol className="grid list-none grid-cols-1 gap-3 p-0 md:grid-cols-2">
                            {setupSteps.map((step, index) => (
                                <li key={step.title} className="fm-panel" style={{ gridAutoFlow: "column", gridTemplateColumns: "auto 1fr", alignItems: "start", gap: "0.9rem", padding: "1rem 1.25rem" }}>
                                    <span className="fm-row-symbol" aria-hidden="true" style={{ fontWeight: 600 }}>{index + 1}</span>
                                    <div><h3 className="fm-h3">{step.title}</h3><p className="fm-body">{step.text}</p></div>
                                </li>
                            ))}
                        </ol>
                    </section>

                    <section className="fm-page" aria-labelledby="sim-trust">
                        <h2 id="sim-trust" className="fm-h2">Safety and compliance</h2>
                        <ul className="grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 lg:grid-cols-4">
                            {trustItems.map(({ title, text, icon: Icon }) => (
                                <li key={title}><div className="fm-tile" style={{ height: "100%" }}>
                                    <span className="fm-row-symbol" aria-hidden="true"><Icon /></span>
                                    <h3 className="fm-h3">{title}</h3>
                                    <p className="fm-body">{text}</p>
                                </div></li>
                            ))}
                        </ul>
                        <p className="fm-panel fm-panel--danger" style={{ gridAutoFlow: "column", gridTemplateColumns: "auto 1fr", alignItems: "start", gap: "0.75rem" }}>
                            <AlertTriangle aria-hidden="true" style={{ width: "1.2rem", height: "1.2rem", marginTop: "0.15rem" }} />
                            <span>You stay responsible for consent, opt-out handling, carrier rules and local SMS law. SIM Relay changes the sending path. It does not remove these duties.</span>
                        </p>
                    </section>

                    <section className="fm-page fm-width-form pb-16" aria-labelledby="sim-faq">
                        <h2 id="sim-faq" className="fm-h2">Questions</h2>
                        <div style={{ display: "grid", gap: "0.5rem" }}>
                            {faqs.map((faq) => (
                                <details key={faq.question} className="fm-panel">
                                    <summary style={{ cursor: "pointer", fontWeight: 600 }}>{faq.question}</summary>
                                    <p className="fm-body" style={{ marginTop: "0.5rem" }}>{faq.answer}</p>
                                </details>
                            ))}
                        </div>
                    </section>
                </div>
            </PageWrapper>
        </FormScope>
    );
}
