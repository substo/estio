import { guidancePath } from "@/lib/auth/host-routing-policy";
import { guidanceHandler } from "@/lib/build/review-guidance-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Keep disabled until the isolated logins, evidence and ingress have been reviewed.
export const POST = guidanceHandler(guidancePath);
