"use client";

import type { ReactNode } from "react";
import type { ProductLink } from "@/lib/website/config";
import type { WebsiteMode } from "@/lib/website/product-sections";
import { WebsiteRegistration, RegistrationAction } from "./product-section";

type Frame = {
    name: string;
    logo?: string;
    navLinks?: ProductLink[];
    footerLinks?: ProductLink[];
    legalLinks?: ProductLink[];
    disclaimer?: string;
};

function ProductLinks({ links }: { links?: ProductLink[] }) {
    return links?.map(({ href, label, children }, index) => {
        if (children?.length) return <details key={index} className="relative">
            <summary className="cursor-pointer py-2">{label}</summary>
            <div className="grid gap-1 border-l pl-3"><ProductLinks links={children} /></div>
        </details>;
        return <a key={index} className="py-2 hover:underline underline-offset-4" href={href}>{label}</a>;
    });
}

export function ProductSite({ mode, frame, children }: { mode: WebsiteMode; frame?: Frame; children: ReactNode }) {
    const logo = frame?.logo;
    return <WebsiteRegistration.Provider value={mode}>
        {mode && frame ? <div className="bg-white text-slate-950 [overflow-wrap:anywhere]">
            <header className="border-b border-slate-200">
                <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-4 md:px-8">
                    <a href="/" className="min-w-0 max-w-[65%] text-xl font-bold tracking-tight">
                        {logo ? <img src={logo} className="max-h-10 max-w-full" alt={frame.name} /> : frame.name}
                    </a>
                    <nav aria-label="Main" className="order-last flex w-full flex-wrap gap-x-6 text-sm font-medium md:order-none md:w-auto">
                        <ProductLinks links={frame.navLinks} />
                    </nav>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                        <a className="rounded-full border border-slate-300 px-4 py-2 font-semibold hover:bg-slate-50" href="/sign-in">Sign in</a>
                        {(mode === "open" || mode === "approval") && <RegistrationAction />}
                    </div>
                </div>
            </header>
            {children}
            <footer className="border-t border-slate-200">
                <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-5 py-8 text-sm md:px-8">
                    <span className="mr-auto font-semibold">{frame.name}</span>
                    <nav aria-label="Footer" className="flex flex-wrap gap-x-5">
                        <ProductLinks links={frame.footerLinks} />
                        <ProductLinks links={frame.legalLinks} />
                    </nav>
                    {frame.disclaimer && <p className="w-full whitespace-pre-line text-slate-600">{frame.disclaimer}</p>}
                </div>
            </footer>
        </div> : children}
    </WebsiteRegistration.Provider>;
}
