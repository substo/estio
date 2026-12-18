import { studioDb } from "@/lib/studio/studio-db";
import { createYoutubeTrendsWebhook } from "@/lib/studio/trends/monitoring/websub";

// YouTube push notifications for Studio Trends monitors (WebSub). Public by design (the hub calls it), so every request is checked
// against a subscription token and, for a notification, the subscription's own HMAC secret. It does no provider call and writes only
// the deduplicated notification row. Off unless STUDIO_TRENDS_YOUTUBE_WEBSUB=1. See lib/studio/trends/monitoring/websub.ts.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const webhook = createYoutubeTrendsWebhook({ db: studioDb });
export const GET = webhook.GET;
export const POST = webhook.POST;
