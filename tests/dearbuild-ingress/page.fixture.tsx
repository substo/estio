import { headers } from "next/headers";
import { isReviewIngress } from "@/lib/auth/review-ingress";

export const dynamic = "force-dynamic";
export default async function DocumentProbe() {
  const path = "FIXTURE_PATH" as "/dearbuild" | "/studio/library";
  const h = await headers();
  if (h.get("x-clerk-auth-status") !== "simulated") throw new Error("Lost middleware override");
  const normalized = h.get("x-fixture-url") === "https://localhost:" + process.env.PORT + path;
  // Only test whether the real authority check could run. Never make a hint.
  return <main>{normalized ? "local-url" : "other-url"} {isReviewIngress(path, h) ? "probe-eligible" : "probe-closed"}</main>;
}
