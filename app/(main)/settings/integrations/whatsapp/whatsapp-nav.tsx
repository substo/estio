"use client";

import { useSettingsHref } from "../../_components/settings-breadcrumb";
import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
    { href: "/settings/integrations/whatsapp", label: "Overview" },
    { href: "/settings/integrations/whatsapp/linked-phone", label: "Linked phone" },
    { href: "/settings/integrations/whatsapp/meta", label: "Meta business" },
];

export function WhatsAppNav() {
    const settingsHref = useSettingsHref();
    const current = usePathname();
    return (
        <nav aria-label="WhatsApp settings" className="fm-tabs">
            {links.map((link) => (
                <Link key={link.href} href={settingsHref(link.href)} className="fm-tab" aria-current={current === link.href ? "page" : undefined}>{link.label}</Link>
            ))}
        </nav>
    );
}
