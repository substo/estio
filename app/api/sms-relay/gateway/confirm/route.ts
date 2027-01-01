import { NextRequest, NextResponse } from "next/server";
import { checkInteractiveApproval, confirmCarrierSubmission, gatewayDevice } from "@/lib/sms-relay/outbox";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
    try {
        const device = await gatewayDevice(req.headers.get("authorization"));
        if (!device) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        const { job_id, attempt_id } = await req.json().catch(() => null) ?? {};
        if (device.capabilities.includes("interactive_sms") && typeof job_id === "string" && attempt_id === undefined) {
            return await checkInteractiveApproval(device, job_id)
                ? NextResponse.json({ status: "ok" })
                : NextResponse.json({ error: "Approval expired" }, { status: 409 });
        }
        if (typeof job_id !== "string" || !job_id || typeof attempt_id !== "string" || !attempt_id) {
            return NextResponse.json({ error: "Missing job or attempt" }, { status: 400 });
        }
        if (!await confirmCarrierSubmission(device, job_id, attempt_id)) {
            return NextResponse.json({ error: "Submission not authorized" }, { status: 409 });
        }
        return NextResponse.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
    } catch {
        return NextResponse.json({ error: "Submission unavailable" }, { status: 500 });
    }
}
