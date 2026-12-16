"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
    { href: "/settings/integrations/whatsapp", label: "Connections" },
    { href: "/settings/integrations/whatsapp/linked-phone", label: "Linked phone" },
    { href: "/settings/integrations/whatsapp/meta", label: "Meta business" },
];

export function WhatsAppNav() {
    const current = usePathname();
    return (
        <nav aria-label="WhatsApp settings" className="fm-tabs">
            {links.map((link) => (
                <Link key={link.href} href={link.href} className="fm-tab" aria-current={current === link.href ? "page" : undefined}>{link.label}</Link>
            ))}
        </nav>
    );
}
