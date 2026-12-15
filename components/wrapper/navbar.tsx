"use client"
import Link from 'next/link';
import * as React from "react";
import { Menu } from "lucide-react";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "../ui/sheet";
import { UserProfile } from "../user-profile";
import ModeToggle from "../mode-toggle";
import { FormButtonLink, formButtonClass } from "@/components/form/button";
import config from "@/config";
import { useAuth, ClerkLoaded } from "@clerk/nextjs";
import { AppLogo, APP_NAME } from "../app-logo";
import { useBrandExperience } from "@/components/wrapper/brand-experience";

/** Public pages for the marketing site. Every target exists; signed-in work starts from "Open Estio". */
const links: { title: string; href: string }[] = [
    { title: "Features", href: "/marketing" },
    { title: "SIM Relay", href: "/sim-relay" },
];

interface NavBarProps {
    logoUrl?: string; // Dark text logo (Light Mode)
    lightUrl?: string; // White text logo (Dark Mode)
}

/** The public marketing header: logo, a few links, and one primary action. The signed-in app uses the app shell instead. */
export default function NavBar({ logoUrl, lightUrl }: NavBarProps) {
    const brand = useBrandExperience();
    const [mounted, setMounted] = React.useState(false);

    React.useEffect(() => {
        setMounted(true);
    }, []);

    let userId = null;
    if (config?.auth?.enabled) {
        const user = useAuth();
        userId = user?.userId;
    }

    // Prevent hydration mismatch from Radix UI random IDs
    if (!mounted) {
        return <div className="fm-header fixed inset-x-0 top-0 z-10" aria-hidden="true" />;
    }

    if (brand === "substo") {
        return (
            <header className="fm-header fixed inset-x-0 top-0 z-10 px-6">
                <AppLogo app="substo" href="/studio" size="sm" showName />
            </header>
        );
    }

    return (
        <header className="fm-header fixed inset-x-0 top-0 z-10">
            <Sheet>
                <SheetTrigger className={formButtonClass({ variant: "ghost", size: "icon", className: "min-[825px]:hidden" })} aria-label="Open menu">
                    <Menu aria-hidden="true" />
                </SheetTrigger>
                <SheetContent side="left" className="border-0">
                    <SheetHeader>
                        <SheetTitle className="fm-h3">{APP_NAME}</SheetTitle>
                    </SheetHeader>
                    <nav aria-label="Main" className="fm-rail mt-4">
                        <SheetClose asChild><Link href="/" className="fm-rail-item fm-rail-item--tall">Home</Link></SheetClose>
                        {links.map((link) => (
                            <SheetClose asChild key={link.href}><Link href={link.href} className="fm-rail-item fm-rail-item--tall">{link.title}</Link></SheetClose>
                        ))}
                        <SheetClose asChild><Link href="/dashboard" className="fm-rail-item fm-rail-item--tall">Open {APP_NAME}</Link></SheetClose>
                    </nav>
                </SheetContent>
            </Sheet>
            <AppLogo size="sm" showName={true} url={logoUrl} lightUrl={lightUrl} />
            <nav aria-label="Main" className="ml-4 flex gap-1 max-[825px]:hidden">
                {links.map((link) => (
                    <Link key={link.href} href={link.href} className="fm-tab">{link.title}</Link>
                ))}
            </nav>
            <div className="ml-auto flex items-center gap-2">
                <ClerkLoaded>
                    {userId && <UserProfile />}
                </ClerkLoaded>
                <FormButtonLink variant="primary" size="sm" href="/dashboard" className="max-[825px]:hidden">Open {APP_NAME}</FormButtonLink>
                <ModeToggle />
            </div>
        </header>
    );
}
