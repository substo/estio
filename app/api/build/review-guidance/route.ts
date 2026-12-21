import { guidancePath } from "@/lib/auth/host-routing-policy";
import { guidanceRoute } from "@/lib/build/review-guidance-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Requires explicit server configuration and isolated database roles.
export const POST = guidanceRoute(guidancePath);
