import { NextResponse } from "next/server";

import { getRuntimeBuildId } from "@/lib/runtime/build-id";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
    const buildId = await getRuntimeBuildId();

    const response = NextResponse.json(
        {
            buildId,
            checkedAt: new Date().toISOString(),
        },
        {
            headers: {
                "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
                Pragma: "no-cache",
                Expires: "0",
            },
        }
    );
    if (process.env.DEARBUILD_REPORTED_SELECTION_ENABLED === "1") {
        try {
            const { reviewCheckReceipt } = await import("@/lib/build/review-check");
            const receipt = await reviewCheckReceipt(buildId);
            if (receipt) response.headers.set("x-estio-review-ready", receipt);
        } catch { /* An unavailable private check must not interrupt health monitoring. */ }
    }
    return response;
}
