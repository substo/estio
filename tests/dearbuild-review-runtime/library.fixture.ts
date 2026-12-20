import { reviewHeaders } from "@/lib/auth/dearbuild-review-http";
import { renderLibraryReviewLaunch } from "@/lib/build/review-authority";
import { getStudioAccess } from "@/lib/studio/access";
import { headers } from "next/headers";
import { reviewNavigation } from "@/lib/auth/review-navigation";
import { ingress, enterRoute, mark } from "./ingress.fixture";
import { dependencies, documentSource } from "./evidence.fixture";

// Only the browser fixture embeds the public ID in the initial saved-sources view.
export async function POST(request: Request) {
  enterRoute(request);
  const deny = () => new Response(null, { status: 403, headers: reviewHeaders });
  if (process.env.REVIEW_FIXTURE !== "reserved" || request.headers.get("content-length") !== "75") return deny();
  const form = Buffer.from(await request.arrayBuffer()).toString("latin1");
  if (!/^reserved=[a-f0-9]{64}\r\n$/.test(form)) return deny();
  const observed = ingress.getStore();
  if (observed && observed.form !== form) return deny();
  const locationId = "private-location";
  const access = await getStudioAccess(locationId);
  if (!access) return deny();
  if (!reviewNavigation("/dearbuild", await headers())) mark("navigation-denied");
  const document = documentSource();
  const id = await renderLibraryReviewLaunch({ path: "/studio/library", view: "sources", searchParams: {},
    locationId, access }, await dependencies(request, document));
  if (id && process.env.REVIEW_BROWSER) {
    if (!/^[a-f0-9]{32}$/.test(id)) throw new Error("Missing public render ID");
    return new Response(document.html.replace("{{render}}", 'data-render="' + id + '"'),
      { headers: { ...reviewHeaders, "content-type": "text/html;charset=utf-8" } });
  }
  return id ? new Response(id, { headers: reviewHeaders }) : deny();
}
