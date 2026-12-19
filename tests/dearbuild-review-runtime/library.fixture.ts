import { reviewHeaders } from "@/lib/auth/dearbuild-review-http";
import { renderLibraryReviewLaunch } from "@/lib/build/review-authority";
import { getStudioAccess } from "@/lib/studio/access";
import { headers } from "next/headers";
import { reviewNavigation } from "@/lib/auth/review-navigation";
import { mark } from "./ingress.fixture";
import { dependencies } from "./evidence.fixture";

// Stand in only for the initial saved-sources view. Return the public ID alone.
export async function POST(request: Request) {
  const deny = () => new Response(null, { status: 403, headers: reviewHeaders });
  if (process.env.REVIEW_FIXTURE !== "reserved" || request.headers.get("content-length") !== "75") return deny();
  const form = Buffer.from(await request.arrayBuffer()).toString("latin1");
  if (!/^reserved=[a-f0-9]{64}\r\n$/.test(form)) return deny();
  const locationId = "private-location";
  const access = await getStudioAccess(locationId);
  if (!access) return deny();
  if (!reviewNavigation("/dearbuild", await headers())) mark("navigation-denied");
  const id = await renderLibraryReviewLaunch({ path: "/studio/library", view: "sources", searchParams: {},
    locationId, access }, dependencies(request, form));
  return id ? new Response(id, { headers: reviewHeaders }) : deny();
}
