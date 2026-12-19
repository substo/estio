"use server";

import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";

import { auth } from "@clerk/nextjs/server";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import db from "@/lib/db";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { verifyUserHasAccessToLocation, verifyUserIsLocationAdmin } from "@/lib/auth/permissions";
import { saveWebsiteLayout } from "@/lib/website/settings-service";
import { isKnowledgeWebsiteReservation } from "@/lib/website/knowledge-publication-policy";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { getLocationContext } from "@/lib/auth/location-context";
import { lockWebsiteLocation } from "@/lib/public-site-domains/service";
import { normalizeEditorSlug } from "@/lib/website-redirects/editor-path";
import { saveEditorRedirect } from "@/lib/website-redirects/editor-save";
import { RedirectValidationError } from "@/lib/website-redirects/policy";

// Reserved slugs to prevent breaking the app
const RESERVED_SLUGS = ["search", "property", "blog", "api", "dashboard", "sign-in"];

function nullableString(value: FormDataEntryValue | null): string | null {
    if (value === null || value === undefined) return null;
    const str = String(value).trim();
    return str ? str : null;
}

async function resolveUserContext() {
    const { userId } = await auth();
    if (!userId) {
        return null;
    }

    const user = await db.user.findUnique({
        where: { authRealm_clerkId: { authRealm: (await getRequestAuthRealm()) || "estio", clerkId: userId } },
        select: { id: true },
    });

    if (!user?.id) {
        return null;
    }

    const activeLocationId = (await getLocationContext())?.id || null;
    if (!activeLocationId) return null;
    return { clerkUserId: userId, localUserId: user.id, activeLocationId };
}

async function assertLocationAccess(clerkUserId: string, locationId: string, activeLocationId: string) {
    if (locationId !== activeLocationId) return false;
    const hasAccess = await verifyUserHasAccessToLocation(clerkUserId, locationId);
    return hasAccess;
}

async function assertLocationAdmin(clerkUserId: string, locationId: string, activeLocationId: string) {
    if (locationId !== activeLocationId) return false;
    const isAdmin = await verifyUserIsLocationAdmin(clerkUserId, locationId);
    return isAdmin;
}

async function resolveRedirectActor(locationId: string) {
    const { user, role, location } = await resolveActiveLocation();
    if (!user || role !== "ADMIN" || location?.id !== locationId) {
        throw new RedirectValidationError("Location admin access is required to create a redirect.");
    }
    return {
        locationId, userId: user.id, realm: location.authRealm,
        platformAccess: location.access === "platform" && user.platformRole === "PLATFORM_ADMIN",
    };
}

// Helper to extract Cloudflare Image IDs from blocks
function extractImageIds(blocks: any): Set<string> {
    const ids = new Set<string>();
    // Regex to capture the ID from: https://imagedelivery.net/<ACCOUNT_HASH>/<IMAGE_ID>/<VARIANT>
    const regex = /imagedelivery\.net\/[^/]+\/([0-9a-fA-F-]+)\//g;

    const traverse = (obj: any) => {
        if (!obj) return;
        if (typeof obj === "string") {
            // Use exec handling for broader compatibility than matchAll iterator
            let match;
            while ((match = regex.exec(obj)) !== null) {
                if (match[1]) ids.add(match[1]);
            }
        } else if (typeof obj === "object") {
            Object.values(obj).forEach(val => traverse(val));
        }
    };

    traverse(blocks);
    return ids;
}

export async function upsertPage(prevState: any, formData: FormData) {
    await assertCrmActionAllowed("content/actions.ts", "upsertPage");
    const context = await resolveUserContext();
    if (!context) return { message: "Unauthorized: No user" };

    const id = (formData.get("id") as string | null) || null;
    const locationIdInput = String(formData.get("locationId") || "").trim();
    let locationId = locationIdInput;
    if (!locationId && id) {
        const existing = await db.contentPage.findUnique({
            where: { id },
            select: { locationId: true },
        });
        locationId = existing?.locationId || "";
    }
    if (!locationId) return { message: "Unauthorized: No Location" };

    const hasAccess = await assertLocationAccess(context.clerkUserId, locationId, context.activeLocationId);
    if (!hasAccess) return { message: "Unauthorized" };

    if (id && isKnowledgeWebsiteReservation(id)) return { message: "Manage this page in Knowledge publication." };

    const title = formData.get("title") as string;
    const slug = normalizeEditorSlug(String(formData.get("slug") || ""));
    const content = formData.get("content") as string; // Legacy/Fallback HTML
    const blocksJson = formData.get("blocks") as string; // JSON String of blocks
    const published = formData.get("published") === "on";
    const headerStyle = formData.get("headerStyle") as string || null;
    const heroImage = formData.get("heroImage") as string || null;
    const metaTitle = formData.get("metaTitle") as string || null;
    const metaDescription = formData.get("metaDescription") as string || null;
    let blocks: any = null;
    if (blocksJson) {
        try {
            blocks = JSON.parse(blocksJson);
        } catch (e) {
            console.error("Failed to parse blocks JSON");
        }
    }

    if (!slug) return { message: "Enter a website address with letters or numbers." };
    if (slug === "dearbuild" || RESERVED_SLUGS.includes(slug)) {
        return { message: `The slug '${slug}' is reserved. Please choose another.` };
    }

    const consent = formData.get("websiteRedirectConsent");
    try {
        const actor = consent === null ? null : await resolveRedirectActor(locationId);
        const oldBlocks = await db.$transaction(async tx => {
            await lockWebsiteLocation(tx, locationId);
            const existing = id ? await tx.contentPage.findFirst({
                where: { id, locationId },
                select: { slug: true, published: true, blocks: true },
            }) : null;
            if (id && !existing) throw new RedirectValidationError("Unauthorized");

            const data = { title, slug, content, blocks, published, headerStyle, heroImage, metaTitle, metaDescription };
            if (id) await tx.contentPage.update({ where: { id, locationId }, data });
            else await tx.contentPage.create({ data: { ...data, locationId } });
            if (actor) await saveEditorRedirect(tx, actor, "page", existing, data, consent);
            return existing?.blocks;
        });

        if (oldBlocks) {
            const newIds = extractImageIds(blocks);
            const idsToDelete = [...extractImageIds(oldBlocks)].filter(imageId => !newIds.has(imageId));
            if (idsToDelete.length) {
                void import("@/lib/cloudflareImages")
                    .then(({ deleteImage }) => Promise.allSettled(idsToDelete.map(imageId => deleteImage(imageId))))
                    .catch(error => console.error("[upsertPage] Image cleanup failed", error));
            }
        }
        if (actor) revalidatePath("/settings/website/redirects");
    } catch (e) {
        if (e instanceof RedirectValidationError) return { message: e.message };
        console.error(e);
        return { message: "Error saving page. Slug might be duplicate." };
    }

    revalidatePath("/admin/content/pages");
    redirect("/admin/content/pages");
}

export async function deletePage(id: string) {
    await assertCrmActionAllowed("content/actions.ts", "deletePage");
    const context = await resolveUserContext();
    if (!context) return { message: "Unauthorized" };

    const page = await db.contentPage.findUnique({
        where: { id },
        select: { id: true, locationId: true },
    });
    if (!page) return { message: "Error deleting page" };

    const hasAccess = await assertLocationAccess(context.clerkUserId, page.locationId, context.activeLocationId);
    if (!hasAccess) return { message: "Unauthorized" };
    if (isKnowledgeWebsiteReservation(id)) return { message: "Withdraw this page in Knowledge publication." };

    try {
        await db.contentPage.delete({
            where: { id: page.id },
        });
        revalidatePath("/admin/content/pages");
        return { message: "Success" };
    } catch (e) {
        return { message: "Error deleting page" };
    }
}

export async function upsertPost(prevState: any, formData: FormData) {
    await assertCrmActionAllowed("content/actions.ts", "upsertPost");
    const context = await resolveUserContext();
    if (!context) return { message: "Unauthorized" };

    const id = (formData.get("id") as string | null) || null;
    const locationIdInput = String(formData.get("locationId") || "").trim();
    let locationId = locationIdInput;
    if (!locationId && id) {
        const existing = await db.blogPost.findUnique({
            where: { id },
            select: { locationId: true },
        });
        locationId = existing?.locationId || "";
    }
    if (!locationId) return { message: "Unauthorized: No Location" };

    const hasAccess = await assertLocationAccess(context.clerkUserId, locationId, context.activeLocationId);
    if (!hasAccess) return { message: "Unauthorized" };

    const title = formData.get("title") as string;
    const slug = normalizeEditorSlug(String(formData.get("slug") || ""));
    const content = formData.get("content") as string;
    const coverImage = formData.get("coverImage") as string;
    const published = formData.get("published") === "on";

    if (!slug) return { message: "Enter a website address with letters or numbers." };
    if (RESERVED_SLUGS.includes(slug)) {
        return { message: `The slug '${slug}' is reserved.` };
    }

    const consent = formData.get("websiteRedirectConsent");
    try {
        const actor = consent === null ? null : await resolveRedirectActor(locationId);
        await db.$transaction(async tx => {
            await lockWebsiteLocation(tx, locationId);
            const existing = id ? await tx.blogPost.findFirst({
                where: { id, locationId },
                select: { slug: true, published: true, publishedAt: true },
            }) : null;
            if (id && !existing) throw new RedirectValidationError("Unauthorized");

            const data = {
                title, slug, content, coverImage, published,
                publishedAt: published ? (existing?.publishedAt ?? new Date()) : null,
            };
            if (id) await tx.blogPost.update({ where: { id, locationId }, data });
            else await tx.blogPost.create({ data: { ...data, locationId } });
            if (actor) await saveEditorRedirect(tx, actor, "post", existing, data, consent);
        });
        if (actor) revalidatePath("/settings/website/redirects");
    } catch (e) {
        if (e instanceof RedirectValidationError) return { message: e.message };
        console.error(e);
        return { message: "Error saving post. The address might already be in use." };
    }

    revalidatePath("/admin/content/posts");
    redirect("/admin/content/posts");
}

export async function deletePost(id: string) {
    await assertCrmActionAllowed("content/actions.ts", "deletePost");
    const context = await resolveUserContext();
    if (!context) return { message: "Unauthorized" };

    const post = await db.blogPost.findUnique({
        where: { id },
        select: { id: true, locationId: true },
    });
    if (!post) return { message: "Error deleting post" };

    const hasAccess = await assertLocationAccess(context.clerkUserId, post.locationId, context.activeLocationId);
    if (!hasAccess) return { message: "Unauthorized" };

    try {
        await db.blogPost.delete({
            where: { id: post.id },
        });
        revalidatePath("/admin/content/posts");
        return { message: "Success" };
    } catch (e) {
        return { message: "Error deleting post" };
    }
}

export async function updateHomeConfig(prevState: any, formData: FormData) {
    await assertCrmActionAllowed("content/actions.ts", "updateHomeConfig");
    const context = await resolveUserContext();
    if (!context) return { message: "Unauthorized", success: false };

    const locationId = String(formData.get("locationId") || "").trim();
    const blocksJson = formData.get("blocks") as string;

    if (!locationId) return { message: "Internal Error: No Location ID", success: false };

    const isAdmin = await assertLocationAdmin(context.clerkUserId, locationId, context.activeLocationId);
    if (!isAdmin) {
        return { message: "Unauthorized", success: false };
    }

    let blocks: any[] = [];
    try {
        blocks = JSON.parse(blocksJson);
    } catch (e) {
        return { message: "Invalid Data format", success: false };
    }

    if (!Array.isArray(blocks) || blocks.length > 100) return { message: "Use at most 100 homepage sections.", success: false };
    const genericEdition = await getRequestAuthRealm() === "substo";
    if (genericEdition && blocks.some(block => !block || ["featured-properties", "trusted-partners", "categories"].includes(block.type))) return { message: "Property sections are unavailable in this edition.", success: false };

    // --- TRANSFORM BLOCKS BACK TO SITE CONFIG ---

    // 1. Extract Hero Content
    const heroBlock = blocks.find(b => b.type === "hero");
    let heroContent = {};
    if (heroBlock) {
        // Strip block-specific fields if necessary, but SiteConfig.heroContent is JSON, so we can store it all
        // We might want to remove 'type', 'id' if they exist, but keeping them is harmless
        heroContent = { ...heroBlock };
    }

    // 2. Rebuild Home Sections Logic
    // We map the block list to the { id, type, enabled, order } structure
    const homeSections = blocks.map((block, index) => {
        let type = block.type;
        // Map block types to section types if they differ, but currently they match mostly
        // 'hero' -> 'hero'
        // 'featured-properties' -> 'featured-properties'
        // 'trusted-partners' -> 'trusted-partners'

        // Use a stable ID if possible, or generate one
        const id = block.id || block.type;

        return {
            ...block, // CRITICAL: Preserve all block data (items, title, filter, etc.)
            id: id,
            type: type,
            enabled: block.enabled !== false, // Default to true unless explicitly disabled
            order: index
        };
    });

    console.log("[updateHomeConfig] Saving homeSections count:", homeSections.length);
    const categoriesSection = homeSections.find(s => s.type === 'categories');
    if (categoriesSection) {
        console.log("[updateHomeConfig] Categories Section Items:", (categoriesSection as any).items?.length);
    }

    try {
        // Page content lives in the website document (no SiteConfig copy).
        await saveWebsiteLayout(locationId, { heroContent: heroContent as any, homeSections: homeSections as any }, context.localUserId);
    } catch (e) {
        console.error("Failed to update home config", e);
        return { message: "Database update failed", success: false };
    }

    revalidatePath(`/`); // Revalidate home page
    revalidatePath(`/admin/content/home`);

    return { message: "Home Page updated successfully", success: true };
}

export async function updateFavoritesConfig(prevState: any, formData: FormData) {
    await assertCrmActionAllowed("content/actions.ts", "updateFavoritesConfig");
    const context = await resolveUserContext();
    if (!context) return { success: false, message: "Unauthorized" };

    const locationId = String(formData.get("locationId") || "").trim();
    if (!locationId) return { success: false, message: "Missing location" };

    const isAdmin = await assertLocationAdmin(context.clerkUserId, locationId, context.activeLocationId);
    if (!isAdmin) return { success: false, message: "Unauthorized" };

    const favoritesConfig = {
        title: nullableString(formData.get("title")),
        emptyTitle: nullableString(formData.get("emptyTitle")),
        emptyBody: nullableString(formData.get("emptyBody")),
        headerStyle: nullableString(formData.get("headerStyle")),
        heroImage: nullableString(formData.get("heroImage")),
        metaTitle: nullableString(formData.get("metaTitle")),
        metaDescription: nullableString(formData.get("metaDescription")),
    };

    try {
        // Page content lives in the website document (no SiteConfig copy).
        await saveWebsiteLayout(locationId, { favoritesConfig }, context.localUserId);

        revalidatePath(`/admin/content/favorites`);
        return { success: true, message: "Favorites configuration saved" };
    } catch (error) {
        console.error("Failed to update favorites config:", error);
        return { success: false, message: "Failed to save configuration" };
    }
}

export async function updateSearchConfig(prevState: any, formData: FormData) {
    await assertCrmActionAllowed("content/actions.ts", "updateSearchConfig");
    const context = await resolveUserContext();
    if (!context) return { success: false, message: "Unauthorized" };

    const locationId = String(formData.get("locationId") || "").trim();
    if (!locationId) return { success: false, message: "Missing location" };

    const isAdmin = await assertLocationAdmin(context.clerkUserId, locationId, context.activeLocationId);
    if (!isAdmin) return { success: false, message: "Unauthorized" };

    const searchConfig = {
        metaTitle: nullableString(formData.get("metaTitle")),
        metaDescription: nullableString(formData.get("metaDescription")),
        emptyTitle: nullableString(formData.get("emptyTitle")),
        emptyBody: nullableString(formData.get("emptyBody")),
        headerStyle: nullableString(formData.get("headerStyle")),
        heroImage: nullableString(formData.get("heroImage")),
    };

    try {
        // Page content lives in the website document (no SiteConfig copy).
        await saveWebsiteLayout(locationId, { searchConfig }, context.localUserId);

        revalidatePath(`/admin/content/search`);
        return { success: true, message: "Search configuration saved" };
    } catch (error) {
        console.error("Failed to update search config:", error);
        return { success: false, message: "Failed to save configuration" };
    }
}

export async function updateSubmissionsConfig(prevState: any, formData: FormData) {
    await assertCrmActionAllowed("content/actions.ts", "updateSubmissionsConfig");
    const context = await resolveUserContext();
    if (!context) return { success: false, message: "Unauthorized" };

    const locationId = String(formData.get("locationId") || "").trim();
    if (!locationId) return { success: false, message: "Missing location" };

    const isAdmin = await assertLocationAdmin(context.clerkUserId, locationId, context.activeLocationId);
    if (!isAdmin) return { success: false, message: "Unauthorized" };

    const submissionsConfig = {
        title: nullableString(formData.get("title")),
        metaTitle: nullableString(formData.get("metaTitle")),
        metaDescription: nullableString(formData.get("metaDescription")),
        emptyTitle: nullableString(formData.get("emptyTitle")),
        emptyBody: nullableString(formData.get("emptyBody")),
        headerStyle: nullableString(formData.get("headerStyle")),
        heroImage: nullableString(formData.get("heroImage")),
    };

    try {
        // Page content lives in the website document (no SiteConfig copy).
        await saveWebsiteLayout(locationId, { submissionsConfig }, context.localUserId);

        revalidatePath(`/admin/content/submissions`);
        return { success: true, message: "Submissions configuration saved" };
    } catch (error) {
        console.error("Failed to update submissions config:", error);
        return { success: false, message: "Failed to save configuration" };
    }
}
