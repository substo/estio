"use client";

import { FormButton } from "@/components/form/button";
import { MediaGalleryDialog } from "@/components/media/MediaGalleryDialog";
import { safeImageUrl } from "@/lib/substo-sites/policy";
import { type ProductItem, type ProductSection } from "@/lib/website/product-sections";

function CopyField({ label, value, change, multiline, anchor }: {
    label: string; value?: string; change: (text: string) => void; multiline?: boolean; anchor?: boolean;
}) {
    const props = { className: "fm-field", value: value || "", onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(event.target.value) };
    return <label className="grid gap-1 text-sm">{label}
        {multiline ? <textarea {...props} rows={3} /> : <input {...props} pattern={anchor ? "[a-z][a-z0-9\\-]{0,63}" : undefined}
            title={anchor ? "Start with a lowercase letter. Use lowercase letters, digits and hyphens." : undefined} />}
    </label>;
}

function VisualFields({ item, change, locationId }: {
    item: ProductItem; change: (patch: ProductItem) => void; locationId: string;
}) {
    return <div className="grid gap-3">
        <label className="grid gap-1 text-sm">Product visual
            <select className="fm-field" value={item.visual || ""} onChange={event => change({ visual: event.target.value as ProductItem["visual"] })}>
                <option value="">No visual</option><option value="demo">Demo rows</option><option value="image">Screenshot</option>
            </select>
        </label>
        {item.visual === "demo" && <CopyField label="Demo text (one row per line)" multiline value={item.demo} change={demo => change({ demo })} />}
        {item.visual === "image" && <>
            <p className="fm-meta">Use only fictional data in public screenshots. The image needs a description.</p>
            <div className="flex flex-wrap items-end gap-2">
                <label className="grid min-w-0 flex-1 gap-1 text-sm">Screenshot URL
                    <input className="fm-field" type="url" required pattern="https://.+" value={item.imageUrl || ""}
                        onChange={event => change({ imageUrl: event.target.value })} />
                </label>
                <MediaGalleryDialog siteConfig={{ locationId }} trigger={<FormButton variant="surface">Choose image</FormButton>}
                    onSelect={imageUrl => change({ imageUrl })} />
            </div>
            {item.imageUrl && !safeImageUrl(item.imageUrl) && <p role="alert">Use a public HTTPS image URL.</p>}
            <label className="grid gap-1 text-sm">Image description
                <input className="fm-field" required pattern=".*\S.*" value={item.alt || ""} onChange={event => change({ alt: event.target.value })} />
            </label>
        </>}
    </div>;
}

const rows = { "product-steps": "step", "product-preview": "screen", "product-details": "detail", "product-faq": "question" };

export function ProductFields({ block, change, home, locationId }: {
    block: ProductSection; change: (patch: Partial<ProductSection>) => void; home: boolean; locationId: string;
}) {
    const items = Array.isArray(block.items) ? block.items.map(item => item ?? {}) : [];
    const hero = block.type === "product-hero";
    const faq = block.type === "product-faq";
    const noun = rows[block.type as keyof typeof rows];
    function edit(index: number, patch: ProductItem) {
        change({ items: items.map((item, i) => i === index ? { ...item, ...patch } : item) });
    }
    function move(index: number, offset: number) {
        const next = [...items];
        next.splice(index + offset, 0, ...next.splice(index, 1));
        change({ items: next });
    }
    return <div className="grid gap-3">
        <CopyField label="Section anchor (without #)" anchor value={block.anchor} change={anchor => change({ anchor })} />
        <CopyField label="Eyebrow" value={block.eyebrow} change={eyebrow => change({ eyebrow })} />
        <CopyField label={hero ? "Headline" : "Heading"} value={block.heading} change={heading => change({ heading })} />
        <CopyField label="Supporting text" multiline value={block.body} change={body => change({ body })} />
        {hero && home && <label className="fm-check">
            <input type="checkbox" checked={block.productFrame === true} onChange={event => change({ productFrame: event.target.checked })} />
            <span>Use the product header and footer on all pages. Edit navigation, footer and legal links in Website menus.</span>
        </label>}
        {(hero || block.type === "product-access") && <>
            <p className="fm-meta">Registration follows the current app setting. Sign in stays available.</p>
            <div className="grid gap-3 sm:grid-cols-2">
                <CopyField label="Secondary link text" value={block.linkText} change={linkText => change({ linkText })} />
                <CopyField label="Target anchor (without #)" anchor value={block.target} change={target => change({ target })} />
            </div>
        </>}
        {hero && <VisualFields item={block} change={change} locationId={locationId} />}
        {noun && <>
            {items.map((item, index) => <fieldset key={index} className="grid min-w-0 gap-3 rounded-xl border p-3">
                <legend className="px-1 text-sm font-medium capitalize">{noun} {index + 1}</legend>
                <CopyField label={faq ? "Question" : "Title"} value={item.heading} change={heading => edit(index, { heading })} />
                <CopyField label={faq ? "Answer" : "Description"} multiline value={item.body} change={body => edit(index, { body })} />
                {block.type === "product-preview" && <VisualFields item={item} change={patch => edit(index, patch)} locationId={locationId} />}
                <div className="flex flex-wrap gap-2">
                    <FormButton size="sm" disabled={!index} onClick={() => move(index, -1)}>Move up</FormButton>
                    <FormButton size="sm" disabled={index === items.length - 1} onClick={() => move(index, 1)}>Move down</FormButton>
                    <FormButton size="sm" onClick={() => change({ items: items.filter((_, i) => i !== index) })}>Remove {noun}</FormButton>
                </div>
            </fieldset>)}
            <FormButton variant="surface" disabled={items.length >= 100} onClick={() => change({ items: [...items, {}] })}>Add {noun}</FormButton>
        </>}
    </div>;
}
