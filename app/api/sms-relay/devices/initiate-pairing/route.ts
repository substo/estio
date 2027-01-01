import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { verifyUserIsLocationAdmin } from "@/lib/auth/permissions";
import { issuePairingCode } from "./issue";
import { getLocationContext } from "@/lib/auth/location-context";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
    try {
        const { userId } = await auth();
        if (!userId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const location = await getLocationContext();
        if (!location) {
            return NextResponse.json({ error: "No location found" }, { status: 404 });
        }

        if (!await verifyUserIsLocationAdmin(userId, location.id)) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
        const body = await req.json().catch(() => null);
        if (!body || typeof body !== "object" || Array.isArray(body)) {
            return NextResponse.json({ error: "Invalid pairing request" }, { status: 400 });
        }
        const result = await issuePairingCode(location.id, body);
        if (result.error) return NextResponse.json({ error: result.error }, { status: result.status });
        return NextResponse.json(result.data, { headers: { "Cache-Control": "private, no-store" } });
    } catch {
        console.error("[SmsRelay] Could not initiate pairing");
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
