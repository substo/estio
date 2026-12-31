import { NextResponse } from "next/server";
import { getActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { buildConversationVisibilityWhere } from "@/lib/conversations/contact-assignment-access";
import { buildConversationReferenceWhere } from "@/lib/conversations/identity";

import db from "@/lib/db";
import { getLocationContext } from "@/lib/auth/location-context";
import {
    createScheduledMessage,
    listScheduledMessagesForConversation,
} from "@/lib/conversations/scheduled-messages";

export async function GET(request: Request) {
    const location = await getLocationContext();
    const access = location?.id && await getActiveContactsAccess(location.id);
    if (!location?.id || !access) {
        return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const url = new URL(request.url);
    const conversationId = String(url.searchParams.get("conversationId") || "").trim();
    if (!conversationId) {
        return NextResponse.json({ success: false, error: "Missing conversationId." }, { status: 400 });
    }

    const visible = await db.conversation.findFirst({
        where: { AND: [buildConversationReferenceWhere(location.id, conversationId), buildConversationVisibilityWhere(access, "location")] },
        select: { id: true },
    });
    if (!visible) return NextResponse.json({ success: false, error: "Conversation not found." }, { status: 404 });
    const items = await listScheduledMessagesForConversation({
        locationId: location.id,
        conversationId: visible.id,
        includeTerminal: url.searchParams.get("includeTerminal") === "true",
        limit: Number(url.searchParams.get("limit") || 30),
    });

    return NextResponse.json({ success: true, items });
}

export async function POST(request: Request) {
    const location = await getLocationContext();
    const access = location?.id && await getActiveContactsAccess(location.id);
    if (!location?.id || !access) {
        return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const result = await createScheduledMessage({
        locationId: location.id,
        conversationId: body?.conversationId,
        contactId: body?.contactId,
        channel: body?.channel,
        body: body?.body,
        scheduledFor: body?.scheduledFor,
        scheduledTimeZone: body?.scheduledTimeZone,
        scheduledLocal: body?.scheduledLocal,
        source: body?.source || "composer",
        metadata: body?.metadata || null,
        actorUserId: access.internalUserId,
    });

    return NextResponse.json(result, { status: result.success ? 200 : 400 });
}
