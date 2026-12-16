"use client"
import Link from "next/link";
import { AppLogo } from "@/components/app-logo";
import ModeToggle from "@/components/mode-toggle";
import { useBrandExperience } from "@/components/wrapper/brand-experience";

/** The minimal frame for sign-in, sign-up and authorize pages: logo, theme toggle, and only the legal links the brand has. */
export function AuthFrame({ children }: { children: React.ReactNode }) {
    const brand = useBrandExperience();
    return (
        <>
            <header className="fm-header fixed inset-x-0 top-0 z-10">
                <AppLogo size="sm" href="/" />
                <div className="ml-auto flex items-center gap-2"><ModeToggle /></div>
            </header>
            <main className="flex min-h-screen w-full flex-col items-center justify-between pt-[4rem]">{children}</main>
            <footer className="fm-page" style={{ paddingBottom: "2rem" }}>
                <nav aria-label="Legal" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.5rem 1.5rem" }}>
                    <p className="fm-meta">&copy; {new Date().getFullYear()} Substo Digital. All rights reserved.</p>
                    {brand === "substo" ? null : (
                        <div style={{ display: "flex", gap: "1.25rem" }}>
                            <Link href="/terms-of-service" className="fm-link fm-meta">Terms of Service</Link>
                            <Link href="/privacy-policy" className="fm-link fm-meta">Privacy Policy</Link>
                        </div>
                    )}
                </nav>
            </footer>
        </>
    );
}
