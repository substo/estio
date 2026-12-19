import db from "@/lib/db";
import { getVisiblePropertyImageMedia, getVisiblePropertyMedia } from "@/lib/properties/property-media-ai";
import { cache } from "react";
import { APP_DOMAIN } from "@/lib/app-config";
import { resolvePublicSiteDomain } from "@/lib/public-site-domains/service";
import { getBusinessProfile } from "@/lib/business-profile/service";
import { businessView } from "@/lib/business-profile/view";
import { overlayBusinessDetails } from "@/lib/business-profile/overlay";
import { getWebsiteSettings } from "@/lib/website/settings-service";
import { overlayWebsiteLayout } from "@/lib/website/settings";
import type { LocationConfig } from "@/lib/location-config/model";

const publicLocationSelect = { id: true, name: true, domain: true } as const;
type WebsiteConfig = Pick<LocationConfig,
    "locationId" | "domain" | "theme" | "navLinks" | "footerLinks" | "socialLinks" | "legalLinks" |
    "footerDisclaimer" | "footerBio" | "heroContent" | "contactInfo" | "homeSections" |
    "favoritesConfig" | "searchConfig" | "submissionsConfig" | "primaryColor" | "publicListingEnabled">;

async function findEstioWebsiteLocation(domain: string, requirePublication: boolean) {
    // The canonical domain is on Location; managed domains resolve through PublicSiteDomain.
    // The app's own domain has neither: its public site belongs to the platform Location, whose domain stays unset.
    const isAppDomain = domain === APP_DOMAIN;
    const binding = isAppDomain ? null : await resolvePublicSiteDomain(domain);
    if (!isAppDomain && (!binding || binding.redirect || binding.status !== "ACTIVE")) return null;
    return db.location.findFirst({
        where: binding
            ? { id: binding.locationId, authRealm: "estio", isPlatformMaster: false, ...(requirePublication && { websitePublished: true }) }
            : { isPlatformMaster: true, authRealm: "estio", ...(requirePublication && { websitePublished: true }) },
        select: publicLocationSelect,
    });
}

/** Token-bound app links can still resolve their tenant after the website is unpublished. */
export async function getEstioWebsiteSessionLocation(domain: string) {
    return (await findEstioWebsiteLocation(domain, false))?.id ?? null;
}

// Deduplicate reads only within the current render.
export const getSiteConfig = cache(async (domain: string) => {
    const location = await findEstioWebsiteLocation(domain, true);
    if (!location) return null;

    const config: WebsiteConfig = {
        locationId: location.id, domain, theme: null, navLinks: null, footerLinks: null,
        socialLinks: null, legalLinks: null, footerDisclaimer: null, footerBio: null, heroContent: null,
        contactInfo: null, homeSections: null, favoritesConfig: null, searchConfig: null, submissionsConfig: null,
        primaryColor: null, publicListingEnabled: true,
    };
    const [settings, { profile }] = await Promise.all([getWebsiteSettings(location.id), getBusinessProfile(location.id)]);
    const website = overlayBusinessDetails(overlayWebsiteLayout(config, settings?.payload), profile ? businessView(profile, location) : null);
    return { ...website, location: { id: location.id, name: location.name } };
});

export interface SearchParams {
    minPrice?: number;
    maxPrice?: number;
    beds?: number; // Legacy single value (>=)
    bedrooms?: string[]; // New: Array of specific counts e.g. ["2", "3", "5+"]
    baths?: number;
    q?: string; // Generic query
    status?: string; // sale/rent
    type?: string; // Legacy single value
    types?: string[]; // New: Array of subtypes
    categories?: string[]; // New: Array of categories
    location?: string; // Legacy single value
    locations?: string[]; // New: Array of Districts
    areas?: string[]; // New: Array of Specific Areas
    budget?: string; // low, mid, high, luxury
    condition?: string; // New Build, Resale
    reference?: string; // Ref No.
    features?: string[]; // New: Array of features
    filterBy?: string; // New: Special attributes
    source?: string; // New: Created By
}

export const getPublicProperties = cache(async (
    locationId: string,
    params: SearchParams
) => {
    // Dynamic Filter Construction
    const where: any = {
        locationId, // STRICT TENANT ISOLATION
        publicationStatus: 'PUBLISHED',
    };

    if (params.minPrice) where.price = { ...where.price, gte: params.minPrice };
    if (params.maxPrice) where.price = { ...where.price, lte: params.maxPrice };

    // Legacy Beds (>=)
    if (params.beds) where.bedrooms = { gte: params.beds };
    if (params.baths) where.bathrooms = { gte: params.baths };

    // New Advanced Bedrooms Logic (e.g. "2", "3", "5+")
    // Logic: OR condition for exact matches and GTE match for "5+"
    if (params.bedrooms && params.bedrooms.length > 0) {
        const exactBeds = params.bedrooms.filter(b => !b.includes('+')).map(Number);
        const minBeds = params.bedrooms.find(b => b.includes('+'));

        const conditions: any[] = [];
        if (exactBeds.length > 0) {
            conditions.push({ bedrooms: { in: exactBeds } });
        }
        if (minBeds) {
            const minVal = parseInt(minBeds.replace('+', ''));
            conditions.push({ bedrooms: { gte: minVal } });
        }

        if (conditions.length > 0) {
            if (!where.AND) where.AND = [];
            where.AND.push({ OR: conditions });
        }
    }

    // Goal (For Sale / For Rent)
    // SKIP GOAL FILTER IF SEARCHING BY REFERENCE (Direct Lookup should ignore Status)
    if (params.status && !params.reference) {
        // Map "sale" -> "SALE", "rent" -> "RENT"
        const goal = params.status.toUpperCase();
        if (goal === 'SALE' || goal === 'RENT') {
            where.goal = goal;
        }
    }

    // Property Type (Legacy & Advanced)
    if (params.type && params.type !== 'any') {
        where.type = { equals: params.type, mode: 'insensitive' };
    }

    // Advanced Types (Subtypes)
    if (params.types && params.types.length > 0) {
        where.type = { in: params.types, mode: 'insensitive' };
    }

    // Advanced Categories
    if (params.categories && params.categories.length > 0) {
        where.category = { in: params.categories, mode: 'insensitive' };
    }

    // Condition (New Build / Resale)
    if (params.condition && params.condition !== 'any') {
        const condition = params.condition.toLowerCase();
        // Map common terms if necessary, or just use contains/mode insensitive
        // DB has "New", "Resale" usually
        if (condition.includes('new')) {
            where.condition = { contains: 'New', mode: 'insensitive' };
        } else if (condition.includes('resale')) {
            where.condition = { contains: 'Resale', mode: 'insensitive' };
        } else {
            where.condition = { equals: params.condition, mode: 'insensitive' };
        }
    }

    // Features (AND logic - must have all selected)
    if (params.features && params.features.length > 0) {
        where.features = { hasEvery: params.features };
    }

    // Location (Legacy & Advanced)
    const locationConditions: any[] = [];

    // Legacy City Search
    if (params.location && params.location !== 'any') {
        locationConditions.push({ city: { contains: params.location, mode: 'insensitive' } });
        // Also check propertyLocation if city fails?
    }

    // Advanced Locations (Districts)
    if (params.locations && params.locations.length > 0) {
        locationConditions.push({ propertyLocation: { in: params.locations, mode: 'insensitive' } });
        // Fallback or additional check for city matching the district name?
        locationConditions.push({ city: { in: params.locations, mode: 'insensitive' } });
    }

    // Advanced Areas (Villages)
    if (params.areas && params.areas.length > 0) {
        locationConditions.push({ propertyArea: { in: params.areas, mode: 'insensitive' } });
    }

    // Combine Location Conditions
    if (locationConditions.length > 0) {
        if (!where.AND) where.AND = [];
        where.AND.push({ OR: locationConditions });
    }

    // Reference Number
    if (params.reference) {
        if (!where.AND) where.AND = [];
        where.AND.push({
            OR: [
                { reference: { contains: params.reference, mode: 'insensitive' } },
                { slug: { contains: params.reference, mode: 'insensitive' } },
                { agentRef: { contains: params.reference, mode: 'insensitive' } },
            ]
        });
    }

    // Source
    if (params.source) {
        where.source = { equals: params.source, mode: 'insensitive' };
    }

    // Filter By
    if (params.filterBy) {
        switch (params.filterBy) {
            case 'promoted': where.featured = true; break;
            case 'videos': where.media = { some: { kind: 'VIDEO' } }; break;
            case 'matterport': where.media = { some: { kind: 'MATTERPORT' } }; break;
            case 'with_coords': where.latitude = { not: null }; break;
            case 'without_coords': where.latitude = null; break;
            case 'without_price': where.price = { equals: null }; break;
            case 'without_description': where.description = { equals: null }; break; // or empty string check
            case 'without_condition': where.condition = null; break;
            case 'without_bedrooms': where.bedrooms = null; break;
            case 'without_bathrooms': where.bathrooms = null; break;
            case 'without_plot_area': where.plotAreaSqm = null; break;
            case 'without_covered_area': where.coveredAreaSqm = null; break; // Check field name? (coveredAreaSqm is correct per schema)
            case 'without_build_year': where.buildYear = null; break;
        }
    }


    // Budget Logic (translates range to price)
    if (params.budget) {
        // Initialize price object if not exists
        if (!where.price) where.price = {};

        switch (params.budget) {
            case 'low': // Up to 200k
                where.price.lte = 200000;
                break;
            case 'mid': // 200k - 500k
                where.price.gte = 200000;
                where.price.lte = 500000;
                break;
            case 'high': // 500k - 1M
                where.price.gte = 500000;
                where.price.lte = 1000000;
                break;
            case 'luxury': // 1M+
                where.price.gte = 1000000;
                break;
        }
    }

    // Basic text search
    if (params.q) {
        if (!where.OR) where.OR = [];
        where.OR.push(
            { title: { contains: params.q, mode: "insensitive" } },
            { description: { contains: params.q, mode: "insensitive" } },
            { addressLine1: { contains: params.q, mode: "insensitive" } },
            { city: { contains: params.q, mode: "insensitive" } },
            { reference: { contains: params.q, mode: "insensitive" } }, // Also search reference in general search
        );
    }

    const properties = await db.property.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: 50,
        include: {
            media: {
                orderBy: { sortOrder: 'asc' },
            }
        }
    });

    // Map media to images array for UI compatibility
    return properties.map(p => {
        const visibleMedia = getVisiblePropertyMedia(p.media as any);
        const visibleImages = getVisiblePropertyImageMedia(p.media as any);
        return {
            ...p,
            media: visibleMedia,
            images: visibleImages.map((m: any) => m.url),
        };
    });
});


export const getPublicPropertyBySlug = cache(async (locationId: string, slug: string, preview: boolean = false) => {
    const property = await db.property.findFirst({
        where: {
            locationId, // STRICT TENANT ISOLATION
            slug,
            ...(preview ? {} : { publicationStatus: 'PUBLISHED' }),
        },
        include: {
            media: {
                orderBy: { sortOrder: 'asc' }
            }
        }
    });

    if (!property) return null;

    const visibleMedia = getVisiblePropertyMedia(property.media as any);
    const visibleImages = getVisiblePropertyImageMedia(property.media as any);

    return {
        ...property,
        media: visibleMedia,
        images: visibleImages.map((m: any) => m.url),
    };
});

export const getFeaturedProperties = cache(async (locationId: string) => {
    const properties = await db.property.findMany({
        where: {
            locationId,
            featured: true,
            publicationStatus: 'PUBLISHED',
        },
        orderBy: { updatedAt: 'desc' },
        take: 4,
        include: {
            media: {
                orderBy: { sortOrder: 'asc' },
            }
        }
    });

    return properties.map(p => {
        const visibleMedia = getVisiblePropertyMedia(p.media as any);
        const visibleImages = getVisiblePropertyImageMedia(p.media as any);
        return {
            ...p,
            media: visibleMedia,
            images: visibleImages.map((m: any) => m.url),
        };
    });
});

// Reusable interface for categories
export interface CategoryItemConfig {
    title: string;
    image?: string | null;
    filter?: {
        type?: string;
        condition?: string;
        status?: string; // sale/rent
    };
}

export interface CategoryBlockConfig {
    title?: string;
    items?: CategoryItemConfig[];
}

export const getCategoryCounts = cache(async (locationId: string, config?: CategoryBlockConfig) => {
    // Base Where Clause (Tenant Isolation)
    const baseWhere = {
        locationId,
        publicationStatus: 'PUBLISHED' as const
    };

    // Helper to get count and one image
    const getCategoryData = async (whereClause: any) => {
        // If image is provided in config, we don't strictly need to fetch it, but we still need the count.
        // If image is NOT provided, we definitely need to fetch one.
        // For simplicity, let's always fetch one sample property to get a fallback image if needed.
        const count = await db.property.count({ where: { ...baseWhere, ...whereClause } });

        const sample = await db.property.findFirst({
            where: { ...baseWhere, ...whereClause, media: { some: {} } },
            select: { media: { orderBy: { sortOrder: 'asc' } } }
        });

        const visibleMedia = sample ? getVisiblePropertyMedia(sample.media as any) : [];
        return { count, image: visibleMedia[0]?.url || null };
    };

    // Case 1: Dynamic Configuration Provided
    if (config?.items && config.items.length > 0) {
        console.log("getCategoryCounts: Dynamic Config Found", JSON.stringify(config.items, null, 2));
        const results = await Promise.all(config.items.map(async (item) => {
            const where: any = {};
            // ... (existing filter construction) ...
            if (item.filter?.type && item.filter.type !== 'any') {
                const type = item.filter.type.toLowerCase();
                if (type === 'commercial') {
                    where.type = { in: ['Office', 'Shop', 'Commercial', 'Warehouse'], mode: 'insensitive' };
                } else if (type === 'land') {
                    where.type = { in: ['Land', 'Plot', 'Field'], mode: 'insensitive' };
                } else {
                    where.type = { equals: item.filter.type, mode: 'insensitive' };
                }
            }
            if (item.filter?.condition && item.filter.condition !== 'any') {
                const condition = item.filter.condition.toLowerCase();
                // DB has "New", "Resale" usually
                if (condition.includes('new')) {
                    where.condition = { contains: 'New', mode: 'insensitive' };
                } else if (condition.includes('resale')) {
                    where.condition = { contains: 'Resale', mode: 'insensitive' };
                } else {
                    where.condition = { equals: item.filter.condition, mode: 'insensitive' };
                }
            }
            if (item.filter?.status) { // Goal
                const goal = item.filter.status.toUpperCase();
                if (goal === 'SALE' || goal === 'RENT') {
                    where.goal = goal;
                }
            }

            const data = await getCategoryData(where);
            const finalImage = item.image || data.image;
            console.log(`Category: ${item.title} | Config Image: ${item.image ? 'Present' : 'Missing'} | DB Fallback: ${data.image ? 'Present' : 'Missing'} | Used: ${finalImage}`);

            return {
                title: item.title,
                count: data.count,
                image: finalImage, // Prefer config image, fallback to DB sample
                filter: item.filter
            };
        }));
        return { type: 'dynamic' as const, items: results };
    }

    // Case 2: Fallback to Hardcoded Defaults (Legacy Behavior)
    const [
        newVillas,
        resaleVillas,
        resaleApartments,
        newApartments,
        commercial,
        land,
        rentals
    ] = await Promise.all([
        // 1. New Build Villas
        getCategoryData({
            type: { contains: 'villa', mode: 'insensitive' },
            condition: { contains: 'New', mode: 'insensitive' },
            goal: 'SALE'
        }),
        // 2. Resale Villas
        getCategoryData({
            type: { contains: 'villa', mode: 'insensitive' },
            condition: { contains: 'Resale', mode: 'insensitive' },
            goal: 'SALE'
        }),
        // 3. Resale Apartments
        getCategoryData({
            type: { contains: 'apartment', mode: 'insensitive' },
            condition: { contains: 'Resale', mode: 'insensitive' },
            goal: 'SALE'
        }),
        // 4. New Apartments
        getCategoryData({
            type: { contains: 'apartment', mode: 'insensitive' },
            condition: { contains: 'New', mode: 'insensitive' },
            goal: 'SALE'
        }),
        // 5. Commercial
        getCategoryData({
            type: { contains: 'commercial', mode: 'insensitive' },
            goal: 'SALE'
        }),
        // 6. Land
        getCategoryData({
            type: { contains: 'land', mode: 'insensitive' }, // encompasses plot, field
            goal: 'SALE'
        }),
        // 7. Rentals (Any Type)
        getCategoryData({
            goal: 'RENT'
        })
    ]);

    return {
        type: 'static' as const,
        data: {
            newVillas,
            resaleVillas,
            resaleApartments,
            newApartments,
            commercial,
            land,
            rentals
        }
    };
});

export const getFilterCount = cache(async (locationId: string, params: SearchParams) => {
    // Reusing the same filter logic is slightly complex because getPublicProperties is coupled to fetching media and returning full objects.
    // However, we can copy the filter construction logic for optimal performance (using count() instead of findMany()).

    const where: any = {
        locationId,
        publicationStatus: 'PUBLISHED',
    };

    if (params.minPrice) where.price = { ...where.price, gte: params.minPrice };
    if (params.maxPrice) where.price = { ...where.price, lte: params.maxPrice };

    // Legacy Beds (>=)
    if (params.beds) where.bedrooms = { gte: params.beds };
    if (params.baths) where.bathrooms = { gte: params.baths };

    // New Advanced Bedrooms Logic (e.g. "2", "3", "5+")
    // Logic: OR condition for exact matches and GTE match for "5+"
    if (params.bedrooms && params.bedrooms.length > 0) {
        const exactBeds = params.bedrooms.filter(b => !b.includes('+')).map(Number);
        const minBeds = params.bedrooms.find(b => b.includes('+'));

        const conditions: any[] = [];
        if (exactBeds.length > 0) {
            conditions.push({ bedrooms: { in: exactBeds } });
        }
        if (minBeds) {
            const minVal = parseInt(minBeds.replace('+', ''));
            conditions.push({ bedrooms: { gte: minVal } });
        }

        if (conditions.length > 0) {
            if (!where.AND) where.AND = [];
            where.AND.push({ OR: conditions });
        }
    }

    if (params.status && !params.reference) {
        const goal = params.status.toUpperCase();
        if (goal === 'SALE' || goal === 'RENT') {
            where.goal = goal;
        }
    }

    // Property Type (Legacy & Advanced)
    if (params.type && params.type !== 'any') {
        where.type = { equals: params.type, mode: 'insensitive' };
    }

    // Advanced Types (Subtypes)
    if (params.types && params.types.length > 0) {
        where.type = { in: params.types, mode: 'insensitive' };
    }

    // Advanced Categories
    if (params.categories && params.categories.length > 0) {
        where.category = { in: params.categories, mode: 'insensitive' };
    }

    // Condition
    if (params.condition && params.condition !== 'any') {
        const condition = params.condition.toLowerCase();
        if (condition.includes('new')) {
            where.condition = { contains: 'New', mode: 'insensitive' };
        } else if (condition.includes('resale')) {
            where.condition = { contains: 'Resale', mode: 'insensitive' };
        } else {
            where.condition = { equals: params.condition, mode: 'insensitive' };
        }
    }

    // Features (AND logic - must have all selected)
    if (params.features && params.features.length > 0) {
        where.features = { hasEvery: params.features };
    }


    // Location (Legacy & Advanced)
    const locationConditions: any[] = [];

    // Legacy City Search
    if (params.location && params.location !== 'any') {
        locationConditions.push({ city: { contains: params.location, mode: 'insensitive' } });
    }

    // Advanced Locations (Districts)
    if (params.locations && params.locations.length > 0) {
        locationConditions.push({ propertyLocation: { in: params.locations, mode: 'insensitive' } });
        // Fallback or additional check for city matching the district name?
        locationConditions.push({ city: { in: params.locations, mode: 'insensitive' } });
    }

    // Advanced Areas (Villages)
    if (params.areas && params.areas.length > 0) {
        locationConditions.push({ propertyArea: { in: params.areas, mode: 'insensitive' } });
    }

    // Combine Location Conditions
    if (locationConditions.length > 0) {
        if (!where.AND) where.AND = [];
        where.AND.push({ OR: locationConditions });
    }

    if (params.reference) {
        if (!where.AND) where.AND = [];
        where.AND.push({
            OR: [
                { reference: { contains: params.reference, mode: 'insensitive' } },
                { slug: { contains: params.reference, mode: 'insensitive' } },
                { agentRef: { contains: params.reference, mode: 'insensitive' } },
            ]
        });
    }

    if (params.budget) {
        if (!where.price) where.price = {};
        switch (params.budget) {
            case 'low': where.price.lte = 200000; break;
            case 'mid': where.price.gte = 200000; where.price.lte = 500000; break;
            case 'high': where.price.gte = 500000; where.price.lte = 1000000; break;
            case 'luxury': where.price.gte = 1000000; break;
        }
    }

    // Source
    if (params.source) {
        where.source = { equals: params.source, mode: 'insensitive' };
    }

    // Filter By
    if (params.filterBy) {
        switch (params.filterBy) {
            case 'promoted': where.featured = true; break;
            case 'videos': where.media = { some: { kind: 'VIDEO' } }; break;
            case 'matterport': where.media = { some: { kind: 'MATTERPORT' } }; break;
            case 'with_coords': where.latitude = { not: null }; break;
            case 'without_coords': where.latitude = null; break;
            case 'without_price': where.price = { equals: null }; break;
            case 'without_description': where.description = { equals: null }; break;
            case 'without_condition': where.condition = null; break;
            case 'without_bedrooms': where.bedrooms = null; break;
            case 'without_bathrooms': where.bathrooms = null; break;
            case 'without_plot_area': where.plotAreaSqm = null; break;
            case 'without_covered_area': where.coveredAreaSqm = null; break;
            case 'without_build_year': where.buildYear = null; break;
        }
    }


    const count = await db.property.count({ where });
    return count;
});
