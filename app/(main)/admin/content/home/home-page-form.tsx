"use client";

import { useState, useActionState } from "react";
import { updateHomeConfig } from "@/app/(main)/admin/content/actions";
import { BlockEditor } from "@/app/(main)/admin/content/pages/_components/block-editor";
import { FormButton } from "@/components/form/button";
import dynamic from "next/dynamic";
import { saveFailureText } from "../_components/content-text";
import { SectionPicker } from "../pages/_components/section-picker";

const WebsitePreview = dynamic(() => import("../pages/_components/website-preview"));

const initialState = {
    message: "",
    success: false,
};

export function HomePageForm({ initialBlocks, siteConfig, realEstateEnabled = true }: { initialBlocks: any[]; siteConfig: any; realEstateEnabled?: boolean }) {
    const [blocks, setBlocks] = useState<any[]>(() => {
        // Auto-populate defaults for Categories if missing items
        return initialBlocks.map(block => {
            if (block.type === 'categories' && (!block.items || block.items.length === 0)) {
                return {
                    ...block,
                    items: [
                        { title: "New Build Villas", filter: { type: "villa", condition: "New Build", status: "sale" } },
                        { title: "Resale Villas", filter: { type: "villa", condition: "Resale", status: "sale" } },
                        { title: "Resale Apartments", filter: { type: "apartment", condition: "Resale", status: "sale" } },
                        { title: "New Build Apartments", filter: { type: "apartment", condition: "New Build", status: "sale" } },
                        { title: "Commercial", filter: { type: "commercial", status: "sale" } },
                        { title: "Land", filter: { type: "land", status: "sale" } },
                        { title: "Rentals", filter: { status: "rent" } }
                    ]
                };
            }
            return block;
        });
    });

    const [state, formAction, pending] = useActionState(updateHomeConfig, initialState);

    const [preview, setPreview] = useState(false);
    if (preview) return <WebsitePreview home config={siteConfig} page={{ title: siteConfig.name || "", blocks }} close={() => setPreview(false)} />;

    return (
        <div className="grid gap-4">
            <form action={formAction} className="grid gap-4">
                <input type="hidden" name="locationId" value={siteConfig.locationId} />
                <input type="hidden" name="blocks" value={JSON.stringify(blocks)} />

                <div className="fm-toolbar" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
                    <h2 className="fm-h3">Page sections</h2>
                    <SectionPicker platform={Boolean(siteConfig.registrationMode)} propertySections={realEstateEnabled}
                        existingHomeTypes={blocks.map(block => block.type)} onAdd={block => setBlocks(previous => [...previous, block])} />
                </div>

                <BlockEditor
                    blocks={blocks}
                    onChange={setBlocks}
                    home
                    onPreview={() => siteConfig.registrationMode ? setPreview(true) : window.open(siteConfig.domain?.startsWith("/") ? siteConfig.domain : `${siteConfig.domain?.includes("localhost") ? "http" : "https"}://${siteConfig.domain}`, "_blank", "noopener,noreferrer")}
                    siteConfig={siteConfig}
                />

                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.75rem" }}>
                    <FormButton type="submit" variant="primary" loading={pending}>Save home page</FormButton>
                    {state?.message && !pending
                        ? <p role={state.success ? "status" : "alert"} className={state.success ? "fm-meta" : "fm-note"}>{state.success ? state.message : saveFailureText(state.message)}</p>
                        : null}
                </div>
            </form>
        </div>
    );
}
