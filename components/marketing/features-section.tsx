import { Building2, Languages, MessagesSquare, Globe, Radar, Smartphone, UsersRound, type LucideIcon } from "lucide-react";
import Link from "next/link";

const features: { title: string; description: string; icon: LucideIcon; href?: string }[] = [
    { title: "Contacts and companies", description: "Keep every lead, owner and partner in one place, with notes, tasks and history.", icon: UsersRound },
    { title: "Conversations", description: "Talk to clients on WhatsApp and other channels from one inbox.", icon: MessagesSquare },
    { title: "Properties", description: "Import listings from feeds or a web link, and keep them current.", icon: Building2 },
    { title: "Viewings and Live Assist", description: "Plan viewings. Get live translation and help while you talk to a client.", icon: Languages },
    { title: "Prospecting", description: "Find new listings and leads. Review them before they reach your CRM.", icon: Radar },
    { title: "Your website", description: "Publish your own property website from the same data.", icon: Globe },
    { title: "SIM Relay", description: "Send and receive SMS through your own Android phone and SIM card.", icon: Smartphone, href: "/sim-relay" },
];

export function FeaturesSection() {
    return (
        <section className="fm-page" aria-labelledby="features-title">
            <h2 id="features-title" className="fm-h2">What you can do with Estio</h2>
            <ul className="grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
                {features.map(({ title, description, icon: Icon, href }, index) => {
                    const body = (
                        <>
                            <span className="fm-row-symbol" aria-hidden="true"><Icon /></span>
                            <h3 className="fm-h3">{title}</h3>
                            <p className="fm-body">{description}</p>
                        </>
                    );
                    return (
                        <li key={title} className="fm-enter" style={{ "--i": index } as React.CSSProperties}>
                            {href
                                ? <Link href={href} className="fm-tile fm-tile--link">{body}</Link>
                                : <div className="fm-tile">{body}</div>}
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}
