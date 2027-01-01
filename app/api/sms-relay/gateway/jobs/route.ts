import { carrierPilot, isCarrierDevice } from "@/lib/sms-relay/carrier-pilot";
import { NextRequest, NextResponse } from "next/server";
import { gatewayDevice, pollRelayJobs } from "@/lib/sms-relay/outbox";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
    try {
        const device = await gatewayDevice(req.headers.get("authorization"));
        if (!device) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        if (isCarrierDevice(device) && (!carrierPilot(device) ||
            !device.location.smsRelayEnabled || device.location.authRealm !== "estio")) {
            return NextResponse.json({ error: "Carrier pilot is disabled" }, { status: 403 });
        }
        const requested = Number(req.nextUrl.searchParams.get("limit") || 20);
        const limit = Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, 50) : 20;
        const jobs = await pollRelayJobs(device, req.headers.get("x-relay-mode") === "carrier", limit);
        return NextResponse.json(jobs, { headers: { "Cache-Control": "private, no-store" } });
    } catch {
        return NextResponse.json({ error: "Jobs unavailable" }, { status: 500 });
    }
}
