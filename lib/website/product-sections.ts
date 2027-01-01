import type { modes } from "@/lib/access/policy";
import { safeImageUrl } from "@/lib/substo-sites/policy";

export type WebsiteMode = (typeof modes)[number] | "unavailable" | null;

export const productSections = {
    "product-hero": "Product hero",
    "product-steps": "Product walkthrough",
    "product-preview": "Product preview",
    "product-details": "Beta details",
    "product-faq": "Product FAQ",
    "product-access": "Registration action",
} as const;
export type ProductType = keyof typeof productSections;
export const productTypes = Object.keys(productSections) as ProductType[];

export function isProductType(type: unknown): type is ProductType {
    return typeof type === "string" && Object.hasOwn(productSections, type);
}

export function newProductSection(type: ProductType) {
    return {
        type, enabled: true, id: crypto.randomUUID(),
        ...(type === "product-steps" && { anchor: "how-it-works", items: [{}, {}, {}] }),
        ...(type === "product-hero" && { target: "how-it-works", linkText: "See how it works" }),
    };
}

export function hasProductFrame(blocks: unknown) {
    return Array.isArray(blocks) && blocks.some(block => block?.type === "product-hero" && block.enabled !== false && block.productFrame === true);
}

export function fragment(value: unknown) {
    return typeof value === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(value) ? value : undefined;
}

export type ProductItem = {
    heading?: string;
    body?: string;
    visual?: "demo" | "image";
    imageUrl?: string;
    alt?: string;
    demo?: string;
};
export type ProductSection = ProductItem & {
    type: ProductType;
    enabled?: boolean;
    eyebrow?: string;
    anchor?: string;
    linkText?: string;
    target?: string;
    productFrame?: boolean;
    items?: ProductItem[];
};

// Product copy is plain text in both editions. Do not interpret it as HTML or link configuration.
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
function readItem(item: ProductItem, showVisual: boolean) {
    const visual = showVisual && (item?.visual === "image" || item?.visual === "demo") ? item.visual : undefined;
    return {
        heading: text(item?.heading), body: text(item?.body),
        visual,
        imageUrl: visual === "image" ? safeImageUrl(item.imageUrl) ?? undefined : undefined,
        alt: visual === "image" ? text(item.alt) : "",
        demo: visual === "demo" ? text(item.demo) : "",
    };
}

export function readProductSection(block: ProductSection) {
    const hero = block.type === "product-hero";
    const action = hero || block.type === "product-access";
    return {
        ...readItem(block, hero), type: block.type, enabled: block.enabled !== false, eyebrow: text(block.eyebrow), anchor: fragment(block.anchor),
        productFrame: hero && block.productFrame === true,
        linkText: action ? text(block.linkText) : "", target: action ? fragment(block.target) : undefined,
        items: !action && Array.isArray(block.items)
            ? block.items.slice(0, 100).map(item => readItem(item, block.type === "product-preview"))
            : [],
    };
}

/** Drop inactive visuals and unknown fields before serializing client component props. */
export function publicSection(block: any) {
    return isProductType(block?.type) ? readProductSection(block) : block;
}
