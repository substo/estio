"use client";

import { createContext, useContext } from "react";
import { readProductSection, type ProductSection, type WebsiteMode } from "@/lib/website/product-sections";

export const WebsiteRegistration = createContext<WebsiteMode>(null);

export function RegistrationAction({ contrast = false }: { contrast?: boolean } = {}) {
    const mode = useContext(WebsiteRegistration);
    if (!mode) return null;
    if (mode === "approval" || mode === "open") {
        const colors = contrast ? "bg-primary-foreground text-primary" : "bg-primary text-primary-foreground";
        return <a className={`inline-flex min-h-11 items-center justify-center rounded-full px-6 py-3 font-semibold hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 ${colors}`} href="/sign-up">
            {mode === "approval" ? "Request early access" : "Create account"}
        </a>;
    }
    return <p className="text-sm font-medium">
        {mode === "invite" ? "Invitation only. Use the link in your invitation email." :
            mode === "closed" ? "Registration is paused." : "Registration is temporarily unavailable."}
    </p>;
}

type ReadSection = ReturnType<typeof readProductSection>;
type Visual = ReadSection["items"][number];

function ProductVisual({ item, hero }: { item: Visual; hero?: boolean }) {
    if (item.imageUrl && item.alt) {
        return <img className="w-full rounded-xl border border-slate-200 bg-white" src={item.imageUrl}
            alt={item.alt} loading={hero ? "eager" : "lazy"} referrerPolicy="no-referrer" />;
    }
    if (!item.demo) return null;
    return <div className="rounded-xl border border-slate-200 bg-white text-left text-slate-900">
        <div className="flex items-center gap-2 rounded-t-xl border-b bg-slate-50 px-5 py-3 text-xs font-semibold">
            <span className="size-2 rounded-full bg-primary" />Demo
        </div>
        <ul className="divide-y divide-slate-100 px-5">
            {item.demo.split("\n").filter(line => line.trim()).map((line, index) =>
                <li key={index} className="whitespace-pre-wrap py-4 text-sm">{line}</li>)}
        </ul>
    </div>;
}

function ProductList({ section }: { section: ReadSection }) {
    const { type, items } = section;
    if (type === "product-faq") {
        return <div className="mx-auto max-w-3xl divide-y divide-slate-200">
            {items.filter(item => item.heading && item.body).map((item, index) =>
                <details key={index} className="py-1">
                    <summary className="cursor-pointer py-4 text-lg font-semibold">{item.heading}</summary>
                    <p className="whitespace-pre-line pb-5 leading-7 text-slate-700">{item.body}</p>
                </details>)}
        </div>;
    }
    if (type === "product-preview") {
        return <div className="grid gap-14">
            {items.map((item, index) => <figure key={index} className="grid items-center gap-6 md:grid-cols-[1fr_2fr] md:gap-12">
                <figcaption className="space-y-2">
                    {item.heading && <h3 className="text-2xl font-semibold tracking-tight">{item.heading}</h3>}
                    {item.body && <p className="whitespace-pre-line leading-7 text-slate-600">{item.body}</p>}
                </figcaption>
                <ProductVisual item={item} />
            </figure>)}
        </div>;
    }
    const numbered = type === "product-steps";
    const List = numbered ? "ol" : "ul";
    return <List className={numbered ? "grid gap-8 md:grid-cols-3" : "grid gap-6 sm:grid-cols-2"}>
        {items.filter(item => item.heading || item.body).map((item, index) =>
            <li key={index} className="space-y-3 border-t border-slate-200 pt-5">
                {numbered && <span className="inline-grid size-9 place-items-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{index + 1}</span>}
                {item.heading && <h3 className="text-xl font-semibold">{item.heading}</h3>}
                {item.body && <p className="whitespace-pre-line leading-7 text-slate-600">{item.body}</p>}
            </li>)}
    </List>;
}

export function ProductBlock({ block }: { block: ProductSection }) {
    const mode = useContext(WebsiteRegistration);
    if (!mode) return null;
    const section = readProductSection(block);
    const { type, heading, body, eyebrow, anchor, target, linkText } = section;
    const hero = type === "product-hero";
    const action = hero || type === "product-access";
    const split = hero && Boolean(section.demo || (section.imageUrl && section.alt));
    const Heading = hero ? "h1" : "h2";
    return <section id={anchor} className={`scroll-mt-24 px-5 py-12 text-slate-950 [overflow-wrap:anywhere] md:px-8 md:py-20 ${type === "product-preview" || type === "product-access" ? "bg-slate-50" : "bg-white"}`}>
        <div className={`mx-auto grid max-w-6xl items-center gap-10 ${split ? "lg:grid-cols-2" : ""}`}>
            {(heading || body || eyebrow || action) && <div className={`grid gap-5 ${split ? "" : "mx-auto max-w-3xl text-center"}`}>
                {eyebrow && <p className="text-sm font-semibold tracking-wide text-slate-600">{eyebrow}</p>}
                {heading && <Heading className={`text-balance font-bold tracking-tight ${hero ? "text-4xl md:text-6xl" : "text-3xl md:text-4xl"}`}>{heading}</Heading>}
                {body && <p className="whitespace-pre-line text-lg leading-8 text-slate-600">{body}</p>}
                {action && <div className={`flex flex-wrap items-center gap-5 pt-2 ${split ? "" : "justify-center"}`}>
                    <RegistrationAction />
                    {target && linkText && <a className="py-2 font-semibold underline underline-offset-4" href={`#${target}`}>{linkText}</a>}
                    <a className="py-2 font-medium underline underline-offset-4" href="/sign-in">Sign in</a>
                </div>}
            </div>}
            {split && <ProductVisual item={section} hero />}
            {!action && <ProductList section={section} />}
        </div>
    </section>;
}
