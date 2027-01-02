"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
    { href: "/settings/connections/whatsapp", label: "Overview" },
    { href: "/settings/connections/whatsapp/linked-phone", label: "Linked phone" },
    { href: "/settings/connections/whatsapp/meta", label: "Meta business" },
];

export function WhatsAppNav({ linkedOnly = false }: { linkedOnly?: boolean }) {
    const current = usePathname();
    return (
        <nav aria-label="WhatsApp settings" className="fm-tabs">
            {(linkedOnly ? links.slice(0, 2) : links).map((link) => (
                <Link key={link.href} href={link.href} className="fm-tab" aria-current={current === link.href ? "page" : undefined}>{link.label}</Link>
            ))}
        </nav>
    );
}
