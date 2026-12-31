import type { Prisma, PrismaClient } from "@prisma/client";
import { buildConversationReferenceWhere } from "@/lib/conversations/identity";

type DbLike = Pick<PrismaClient, "conversation" | "dealConversationLink">;

export type ResolvedDealConversationRef = {
    ref: string;
    conversationId: string;
    legacyConversationRef: string | null;
};

export type DealConversationRefSource = {
    conversationIds?: Array<string | null | undefined> | null;
    conversationLinks?: Array<{
        conversationId?: string | null;
        legacyConversationRef?: string | null;
    }> | null;
};

export function collectDealConversationReferences(deal: DealConversationRefSource): {
    linkedConversationIds: string[];
    legacyConversationRefs: string[];
    fallbackConversationRefs: string[];
    allRefs: string[];
} {
    const linkedConversationIds = Array.from(new Set(
        (deal.conversationLinks || [])
            .map((link) => String(link.conversationId || "").trim())
            .filter(Boolean)
    ));

    const legacyConversationRefs = Array.from(new Set([
        ...(deal.conversationIds || []),
        ...(deal.conversationLinks || []).map((link) => link.legacyConversationRef),
    ].map((ref) => String(ref || "").trim()).filter(Boolean)));

    const fallbackConversationRefs = linkedConversationIds.length > 0
        ? linkedConversationIds
        : legacyConversationRefs;

    return {
        linkedConversationIds,
        legacyConversationRefs,
        fallbackConversationRefs,
        allRefs: Array.from(new Set([...linkedConversationIds, ...legacyConversationRefs])),
    };
}

export async function resolveDealConversationRefs(
    db: DbLike,
    locationId: string,
    refs: string[],
    visibility?: Prisma.ConversationWhereInput,
): Promise<ResolvedDealConversationRef[]> {
    const normalizedRefs = Array.from(new Set(
        (Array.isArray(refs) ? refs : [])
            .map((ref) => String(ref || "").trim())
            .filter(Boolean)
    ));
    if (!locationId || normalizedRefs.length === 0) return [];

    const resolved: ResolvedDealConversationRef[] = [];
    const seenConversationIds = new Set<string>();
    for (const ref of normalizedRefs) {
        const conversation = await db.conversation.findFirst({
            where: visibility
                ? { AND: [buildConversationReferenceWhere(locationId, ref), visibility] }
                : buildConversationReferenceWhere(locationId, ref),
            select: { id: true, ghlConversationId: true },
        });
        if (!conversation?.id || seenConversationIds.has(conversation.id)) continue;
        seenConversationIds.add(conversation.id);
        resolved.push({
            ref,
            conversationId: conversation.id,
            legacyConversationRef: conversation.ghlConversationId || (conversation.id !== ref ? ref : null),
        });
    }
    return resolved;
}

export async function syncDealConversationLinks(
    db: DbLike,
    args: {
        dealId: string;
        locationId: string;
        conversationRefs: string[];
    }
) {
    const resolved = await resolveDealConversationRefs(db, args.locationId, args.conversationRefs);
    for (const item of resolved) {
        await db.dealConversationLink.upsert({
            where: {
                dealId_conversationId: {
                    dealId: args.dealId,
                    conversationId: item.conversationId,
                },
            },
            create: {
                dealId: args.dealId,
                conversationId: item.conversationId,
                legacyConversationRef: item.legacyConversationRef,
            },
            update: {
                legacyConversationRef: item.legacyConversationRef,
            },
        });
    }
    return resolved;
}
