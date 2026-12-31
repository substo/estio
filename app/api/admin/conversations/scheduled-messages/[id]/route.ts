import { NextResponse } from "next/server";

import db from "@/lib/db";
import { getActiveContactsAccess } from "@/lib/contacts/active-location-access";
import { buildConversationVisibilityWhere } from "@/lib/conversations/contact-assignment-access";
import {
    cancelScheduledMessage,
    sendScheduledMessageNow,
    updateScheduledMessage,
} from "@/lib/conversations/scheduled-messages";

type RouteContext = {
    params: Promise<{ id: string }> | { id: string };
};

async function visibleSchedule(id: string) {
    const access = await getActiveContactsAccess();
    if (!access) return null;
    return db.scheduledMessage.findFirst({
        where: {
            id, locationId: access.locationId, location: { authRealm: "estio" },
            conversation: buildConversationVisibilityWhere(access, "location"),
        },
        select: { locationId: true },
    });
}

export async function PATCH(request: Request, context: RouteContext) {
    const { id } = await context.params;
    const target = await visibleSchedule(id);
    if (!target) return NextResponse.json({ success: false, error: "Scheduled message not found." }, { status: 404 });
    const body = await request.json().catch(() => ({}));
    const result = await updateScheduledMessage({
        locationId: target.locationId, id,
        body: body?.body,
        scheduledFor: body?.scheduledFor,
        scheduledTimeZone: body?.scheduledTimeZone,
        scheduledLocal: body?.scheduledLocal,
        channel: body?.channel,
    });

    return NextResponse.json(result, { status: result.success ? 200 : 400 });
}

export async function DELETE(_request: Request, context: RouteContext) {
    const { id } = await context.params;
    const target = await visibleSchedule(id);
    if (!target) return NextResponse.json({ success: false, error: "Scheduled message not found." }, { status: 404 });
    const result = await cancelScheduledMessage({
        locationId: target.locationId, id,
    });

    return NextResponse.json(result, { status: result.success ? 200 : 400 });
}

export async function POST(_request: Request, context: RouteContext) {
    const { id } = await context.params;
    const target = await visibleSchedule(id);
    if (!target) return NextResponse.json({ success: false, error: "Scheduled message not found." }, { status: 404 });
    const result = await sendScheduledMessageNow({
        locationId: target.locationId, id,
    });

    return NextResponse.json(result, { status: result.success ? 200 : 400 });
}
