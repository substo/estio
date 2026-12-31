import db from "@/lib/db";
import { getActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { getGoogleTokens } from "@/lib/google/credentials";
import {
    formatDateTimeLocalInTimeZone, formatViewingDateTimeWithTimeZoneLabel,
    normalizeIanaTimeZoneOrThrow, parseViewingDateTimeInput
} from "@/lib/viewings/datetime";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const MAX_AGE = MINUTE;
const STAFF_CHECK = "Availability unverified. Check with the agent before offering a time.";

type Slot = { start: string; end: string; available: true };
type Scope = {
    locationId: string;
    agentUserId: string;
    contactId: string;
    conversationId: string;
    propertyId: string;
};

interface Options {
    scope?: Scope;
    bufferMinutes?: number;
    slotStepMinutes?: number;
    requestedTime?: { day: "today" | "tomorrow" | number; hour24: number; minute: number };
}

export function unknownAvailability() {
    return { status: "unknown" as const, freeSlots: [], slots: [], evidence: null, message: STAFF_CHECK };
}

// A lead assignment, model argument or first member of a workspace is not an access grant.
// Re-read the same relationships after the network round trip, including the listing version.
async function readScope(userId: string, scope?: Scope) {
    if (!scope || scope.agentUserId !== userId ||
        ![userId, scope.locationId, scope.contactId, scope.conversationId, scope.propertyId]
            .every(value => typeof value === "string" && value.trim())) return null;
    const { locationId, contactId, conversationId, propertyId } = scope;
    const access = await getActiveContactsAccess(locationId);
    if (access?.internalUserId !== userId || access.locationId !== locationId) return null;
    const conversation = await db.conversation.findFirst({
        where: {
            id: conversationId, locationId, contactId, deletedAt: null, archivedAt: null,
            location: { authRealm: "estio" },
            contact: { locationId, assignedUserId: userId, OR: [
                { leadAssignedToAgent: userId }, { leadAssignedToAgent: null }
            ] },
        },
        select: {
            lastMessageAt: true, location: { select: { timeZone: true } },
            contact: { select: { assignedUser: { select: { email: true, timeZone: true } } } }
        }
    });
    const owner = conversation?.contact.assignedUser;
    if (!conversation || !owner?.email) return null;
    const timeZone = normalizeIanaTimeZoneOrThrow(conversation.location.timeZone);
    if (/^[+-]/.test(timeZone) || (owner.timeZone && owner.timeZone !== timeZone)) return null;
    const property = await db.property.findFirst({
        where: { id: propertyId, locationId, status: "ACTIVE" },
        select: { title: true, updatedAt: true }
    });
    if (!property) return null;
    const { accessToken } = await getGoogleTokens(userId);
    if (!accessToken) return null;
    return {
        accessToken, timeZone, email: owner.email.trim().toLowerCase(), propertyTitle: property.title,
        propertyVersion: property.updatedAt.getTime(), lastMessageAt: conversation.lastMessageAt.getTime()
    };
}

// Never normalize a past year, impossible date, or time without an explicit offset.
function instant(value: unknown): number {
    if (value instanceof Date && Number.isFinite(value.getTime())) return value.getTime();
    if (typeof value !== "string" ||
        !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(value) ||
        new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10) ||
        !Number.isFinite(Date.parse(value))) throw new Error("Invalid calendar interval");
    return Date.parse(value);
}

function requestedBoundary(value: Date | string | undefined, timeZone: string) {
    const ms = instant(value);
    if (typeof value === "string" && !value.endsWith("Z") &&
        formatDateTimeLocalInTimeZone(new Date(ms), timeZone) !== value.slice(0, 16)) {
        throw new Error("Offset does not match the workspace time zone");
    }
    return ms;
}

function localTime(day: string, clock: string, scheduledTimeZone: string) {
    return parseViewingDateTimeInput({ scheduledLocal: day + "T" + clock, scheduledTimeZone }).utcDate.getTime();
}

function requestedInstant(request: NonNullable<Options["requestedTime"]>, now: number, timeZone: string) {
    if (typeof request.day === "number" && (!Number.isInteger(request.day) || request.day < 0 || request.day > 6)) {
        throw new Error("Invalid weekday");
    }
    const day = new Date(formatDateTimeLocalInTimeZone(new Date(now), timeZone).slice(0, 10));
    const delta = request.day === "today" ? 0 : request.day === "tomorrow" ? 1 :
        (request.day - day.getUTCDay() + 7) % 7 || 7;
    day.setUTCDate(day.getUTCDate() + delta);
    const clock = [request.hour24, request.minute].map(n => String(n).padStart(2, "0")).join(":");
    return localTime(day.toISOString().slice(0, 10), clock, timeZone);
}

// These are search limits only. No interval leaves this module without a fresh, complete check.
function workingIntervals(start: number, end: number, duration: number, step: number, timeZone: string) {
    const intervals: number[] = [];
    const day = new Date(formatDateTimeLocalInTimeZone(new Date(start), timeZone).slice(0, 10));
    const last = new Date(formatDateTimeLocalInTimeZone(new Date(end), timeZone).slice(0, 10));
    for (; day <= last; day.setUTCDate(day.getUTCDate() + 1)) {
        if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
        const date = day.toISOString().slice(0, 10);
        const open = localTime(date, "09:00", timeZone);
        const close = localTime(date, "18:00", timeZone);
        if (close - open !== 9 * 60 * MINUTE) continue;
        const first = end - start === duration ? start : open + Math.max(0, Math.ceil((start - open) / step)) * step;
        for (let t = first; t >= open && t + duration <= Math.min(end, close); t += step) intervals.push(t);
    }
    return intervals;
}

// Access-token-only reads avoid the OAuth refresh listener, which persists tokens.
// Verify the provider's response date as well as local elapsed time. Never reuse cached evidence.
async function calendarRead(path: string, token: string, body?: object) {
    const sentAt = Date.now();
    const response = await fetch("https://www.googleapis.com/calendar/v3/" + path, {
        method: body ? "POST" : "GET",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", "Cache-Control": "no-cache" },
        body: body && JSON.stringify(body), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8_000)
    });
    const checkedAt = Date.parse(response.headers.get("date") || "");
    if (response.status !== 200 || !Number.isFinite(checkedAt) || checkedAt < sentAt - 1000 ||
        checkedAt > Date.now() || Number(response.headers.get("age")) !== 0) throw new Error("Unverified calendar response");
    const data = await response.json();
    if (!data || "error" in data || "errors" in data || "nextPageToken" in data) throw new Error("Partial calendar response");
    return { data, checkedAt };
}

async function readBusy(owner: NonNullable<Awaited<ReturnType<typeof readScope>>>, min: number, max: number) {
    const { data: primary } = await calendarRead("users/me/calendarList/primary", owner.accessToken);
    if (primary.primary !== true || primary.accessRole !== "owner" || primary.deleted ||
        primary.id?.toLowerCase() !== owner.email || primary.timeZone !== owner.timeZone) {
        throw new Error("Calendar owner or time zone mismatch");
    }
    const { data, checkedAt } = await calendarRead("freeBusy", owner.accessToken, {
        timeMin: new Date(min).toISOString(), timeMax: new Date(max).toISOString(),
        timeZone: owner.timeZone, items: [{ id: primary.id }]
    });
    const entry = data.calendars?.[primary.id];
    if (data.kind !== "calendar#freeBusy" || instant(data.timeMin) !== min || instant(data.timeMax) !== max ||
        (data.timeZone !== undefined && data.timeZone !== owner.timeZone) ||
        (data.groups !== undefined && (typeof data.groups !== "object" || Array.isArray(data.groups) || Object.keys(data.groups).length !== 0)) ||
        !entry || Object.keys(data.calendars).length !== 1 || "error" in entry || "nextPageToken" in entry ||
        ("errors" in entry && (!Array.isArray(entry.errors) || entry.errors.length)) || !Array.isArray(entry.busy)) {
        throw new Error("Incomplete calendar evidence");
    }
    const busy = entry.busy.map((range: { start: string; end: string }) => {
        const start = instant(range.start);
        const end = instant(range.end);
        if ("error" in range || "errors" in range || start >= end || end <= min || start >= max) throw new Error("Invalid busy interval");
        return { start, end };
    }) as { start: number; end: number }[];
    return { busy, checkedAt };
}

export async function checkAvailability(
    userId: string, startDate: Date | string | undefined, endDate: Date | string | undefined,
    durationMinutes = 60, options: Options = {}
) {
    const started = Date.now();
    try {
        const { scope, requestedTime, bufferMinutes = 0, slotStepMinutes = 60 } = options;
        if (!scope || ![durationMinutes, bufferMinutes, slotStepMinutes].every(Number.isInteger) ||
            durationMinutes < 1 || durationMinutes > 540 || bufferMinutes < 0 || bufferMinutes > 1440 ||
            slotStepMinutes < 5 || slotStepMinutes > 540) return unknownAvailability();
        const owner = await readScope(userId, scope);
        if (!owner) return unknownAvailability();
        const { timeZone, propertyTitle } = owner;
        const duration = durationMinutes * MINUTE;
        const buffer = bufferMinutes * MINUTE;
        const start = requestedTime ? requestedInstant(requestedTime, started, timeZone) : requestedBoundary(startDate, timeZone);
        const end = requestedTime ? start + duration : requestedBoundary(endDate, timeZone);
        if (start < started || end - start < duration || end - start > 31 * DAY ||
            start % MINUTE || end % MINUTE) return unknownAvailability();
        const intervals = workingIntervals(start, end, duration, slotStepMinutes * MINUTE, timeZone);
        if (!intervals.length) return unknownAvailability();
        const { busy, checkedAt } = await readBusy(owner, start - buffer, end + buffer);
        const current = await readScope(userId, scope);
        if (!current || current.accessToken !== owner.accessToken || current.email !== owner.email ||
            current.timeZone !== timeZone || current.propertyVersion !== owner.propertyVersion ||
            current.lastMessageAt !== owner.lastMessageAt) return unknownAvailability();

        const now = Date.now();
        const expiresAt = Math.min(checkedAt + MAX_AGE, intervals[0]);
        if (started > now || now - started >= MAX_AGE || now >= expiresAt) return unknownAvailability();
        const freeSlots: Slot[] = intervals
            .filter(t => !busy.some(b => t < b.end + buffer && t + duration > b.start - buffer))
            .map(t => ({ start: new Date(t).toISOString(), end: new Date(t + duration).toISOString(), available: true }));
        const evidence = {
            userId, locationId: scope.locationId, propertyId: scope.propertyId, propertyTitle, timeZone,
            start: new Date(start).toISOString(), end: new Date(end).toISOString(),
            durationMinutes, bufferMinutes, source: "Google Calendar", checkedAt: new Date(checkedAt).toISOString(),
            expiresAt: new Date(expiresAt).toISOString(), ownerApprovalRequired: true
        };
        return {
            status: freeSlots.length ? "free" as const : "busy" as const, freeSlots, evidence,
            message: formatReview(evidence, freeSlots.slice(0, 3))
        };
    } catch {
        // Do not leak OAuth, event or attendee details into tool traces.
        return unknownAvailability();
    }
}

function formatReview(evidence: {
    timeZone: string; propertyTitle: string; start: string; end: string; source: string; checkedAt: string;
}, slots: Slot[]) {
    const format = (iso: string) => formatViewingDateTimeWithTimeZoneLabel(iso, evidence.timeZone);
    const options = slots.map(slot => format(slot.start) + " – " + format(slot.end)).join("\n");
    return [
        evidence.propertyTitle, "Requested window " + format(evidence.start) + " – " + format(evidence.end),
        evidence.source + " checked " + evidence.checkedAt,
        options ? "Agent calendar candidates for review\n" + options : "No free interval found for this request.",
        "Property access still needs owner approval. No viewing has been booked."
    ].join("\n");
}

export async function proposeSlots(agentUserId: string, propertyId: string, daysAhead = 7, options: Options = {}) {
    if (!propertyId || options.scope?.propertyId !== propertyId || options.requestedTime ||
        !Number.isInteger(daysAhead) || daysAhead < 2 || daysAhead > 31) return unknownAvailability();
    const now = Math.ceil(Date.now() / MINUTE) * MINUTE;
    const result = await checkAvailability(agentUserId, new Date(now + DAY), new Date(now + daysAhead * DAY), 60,
        { ...options, bufferMinutes: options.bufferMinutes ?? 30 });
    if (!result.evidence || Date.parse(result.evidence.expiresAt) <= Date.now()) return unknownAvailability();
    const { evidence, status } = result;
    const days = new Set<string>();
    const slots: Slot[] = [];
    for (const slot of result.freeSlots) {
        const day = formatDateTimeLocalInTimeZone(slot.start, evidence.timeZone).slice(0, 10);
        if (days.has(day)) continue;
        slots.push(slot);
        days.add(day);
        if (slots.length === 3) break;
    }
    return { status, evidence, slots, message: formatReview(evidence, slots) };
}
