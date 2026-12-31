"use server";

import { createHash } from "node:crypto";
import { z } from "zod";
import db from "@/lib/db";
import { assertCrmActionAllowed } from "@/lib/auth/crm-action-guard";
import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { getActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { checkAvailability } from "@/lib/ai/tools/calendar";
import { requestedViewingTime } from "@/lib/ai/calendar-review";
import { formatDateTimeLocalInTimeZone, normalizeIanaTimeZoneOrThrow, parseViewingDateTimeInput } from "@/lib/viewings/datetime";
import { getConversationStarter, type StarterRequest } from "./starter-actions";

const choice = z.object({
    revision: z.string().length(64), propertyId: z.string().min(1).max(256),
    local: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/),
}).strict();

// A hint for staff to confirm, anchored to the message date. Never roll a past request forward.
function timeHint(body: string, received: Date, zone: string) {
    const when = requestedViewingTime(body);
    if (!when || /\b(not|cancel|instead|except|after|before|or|later|earlier)\b/i.test(body)) return "";
    const date = new Date(formatDateTimeLocalInTimeZone(received, zone).slice(0, 10));
    const delta = when.day === "tomorrow" ? 1 : when.day === "today" ? 0 : (when.day - date.getUTCDay() + 7) % 7;
    date.setUTCDate(date.getUTCDate() + delta);
    const local = date.toISOString().slice(0, 10) + "T" + [when.hour24, when.minute].map(n => String(n).padStart(2, "0")).join(":");
    try {
        return parseViewingDateTimeInput({ scheduledLocal: local, scheduledTimeZone: zone }).utcDate.getTime() > Date.now() ? local : "";
    } catch { return ""; }
}

async function current(target: StarterRequest) {
    const starter = await getConversationStarter(target, "calendar");
    if (!starter?.revision || !("skillId" in starter) || starter.skillId !== "viewing_management" ||
        !target.latestMessageId || target.enquiry) return null;
    const { accountId, locationId, conversationId, latestMessageId, contactId } = target;
    const access = await getActiveContactsAccess(locationId);
    if (!access || access.userId !== accountId || access.locationId !== locationId) return null;
    const agentUserId = access.internalUserId;
    const link = await db.message.findFirst({
        where: { id: latestMessageId, conversationId, direction: "inbound", conversation: {
            locationId, contactId, location: { authRealm: "estio" },
            contact: { locationId, assignedUserId: agentUserId, OR: [{ leadAssignedToAgent: agentUserId }, { leadAssignedToAgent: null }] },
        } },
        select: { body: true, createdAt: true, conversation: { select: { location: { select: { timeZone: true } } } } },
    });
    if (!link || !agentUserId) return null;
    const timeZone = normalizeIanaTimeZoneOrThrow(link.conversation.location.timeZone);
    const listings = await db.property.findMany({
        where: { locationId, status: "ACTIVE", contactRoles: { some: { contactId } } },
        select: { id: true, title: true, reference: true, updatedAt: true }, orderBy: { id: "asc" }, take: 25,
    });
    const revision = createHash("sha256").update(JSON.stringify([starter.revision, timeZone, agentUserId, listings])).digest("hex");
    return { agentUserId, review: { revision, timeZone, suggested: timeHint(link.body || "", link.createdAt, timeZone),
        properties: listings.map(p => ({ id: p.id, title: p.reference ? p.title + " · " + p.reference : p.title })) } };
}

export async function reviewViewingCalendar(target: StarterRequest, selection?: z.infer<typeof choice>) {
    await assertCrmActionAllowed("conversations/viewing-calendar-actions.ts", "reviewViewingCalendar");
    if (await getRequestAuthRealm() !== "estio") return null;
    try {
        const original = await current(target);
        if (!original) return null;
        const { review, agentUserId } = original;
        if (selection === undefined) return { ...review, result: null };
        const { revision, propertyId, local } = choice.parse(selection);
        if (revision !== review.revision || !review.properties.some(p => p.id === propertyId)) return null;
        const start = parseViewingDateTimeInput({ scheduledLocal: local, scheduledTimeZone: review.timeZone }).utcDate;
        const end = new Date(start.getTime() + 60 * 60_000);
        const { locationId, contactId, conversationId } = target;
        const { evidence, status } = await checkAvailability(agentUserId, start, end, 60, {
            scope: { locationId, contactId, conversationId, propertyId, agentUserId }, bufferMinutes: 30,
        });
        if ((await current(target))?.review.revision !== revision) return null;
        if (!evidence || evidence.start !== start.toISOString() || evidence.end !== end.toISOString() ||
            evidence.timeZone !== review.timeZone || evidence.propertyId !== propertyId ||
            evidence.userId !== agentUserId || evidence.locationId !== locationId) return { ...review, result: null };
        const validFor = Date.parse(evidence.expiresAt) - Date.now();
        return { ...review, result: validFor > 0 && validFor <= 60000 ? { status, checkedAt: evidence.checkedAt, validFor } : null };
    } catch { return null; }
}
