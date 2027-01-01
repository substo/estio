"use client";

import { Plus } from "lucide-react";
import { FormButton } from "@/components/form/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { newProductSection, productSections, productTypes, type ProductSection } from "@/lib/website/product-sections";

const standard = {
    hero: "Hero section", text: "Text", features: "Features", "feature-section": "Feature section",
    stats: "Statistics", cta: "Call to action", testimonials: "Testimonials", pricing: "Pricing",
    accordion: "Questions and answers", gallery: "Gallery", form: "Form",
} as const;
const property = { categories: "Categories (search grid)", "featured-properties": "Featured properties", "trusted-partners": "Trusted partners" };
type Section = ProductSection | { type: keyof typeof standard | keyof typeof property; enabled: boolean; animation: string; id: string };

export function SectionPicker({ platform, propertySections, onAdd, existingHomeTypes }: {
    platform: boolean; propertySections?: boolean; onAdd: (section: Section) => void; existingHomeTypes?: string[];
}) {
    const choices = { ...standard, ...(propertySections ? property : {}) };
    return <DropdownMenu>
        <DropdownMenuTrigger asChild>
            <FormButton variant="surface" icon={<Plus aria-hidden="true" />}>Add section</FormButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-[min(70dvh,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto">
            {platform && <>
                {productTypes.map(type => <DropdownMenuItem key={type}
                    disabled={type === "product-hero" && existingHomeTypes?.includes(type)}
                    onSelect={() => onAdd(newProductSection(type))}>{productSections[type]}</DropdownMenuItem>)}
                <DropdownMenuSeparator />
            </>}
            {Object.entries(choices).map(([type, label]) => <DropdownMenuItem key={type}
                disabled={(type === "hero" || type in property) && existingHomeTypes?.includes(type)}
                onSelect={() => onAdd({ type: type as keyof typeof choices, enabled: true, animation: "none", id: crypto.randomUUID() })}>
                {label}
            </DropdownMenuItem>)}
        </DropdownMenuContent>
    </DropdownMenu>;
}
