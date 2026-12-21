import "server-only";
import { headers } from "next/headers";
import { reportedReviewMode, reviewEnabled } from "@/lib/auth/dearbuild-review-http";
import { documentHeader } from "@/lib/auth/review-navigation";
import { getReviewHostHint } from "@/lib/build/review-host-gate";

// The request marker only nominates a page. Authorization must succeed
// independently before importing the client entry or sending a private hint.
export async function reviewDocument(page: Parameters<typeof getReviewHostHint>[0]) {
  try {
    if (!reviewEnabled() || reportedReviewMode() === "closed") return null;
    if (reportedReviewMode() === "reported") {
      const { reportedDocument } = await import("@/lib/build/reported-runtime");
      const entry = await reportedDocument(page);
      if (!entry) return null;
      const { ReviewEntry } = await import("./entry");
      return <ReviewEntry path={page.path} hint={entry.hint} reported
        renderId={"renderId" in entry ? entry.renderId : undefined} />;
    }
    if ((await headers()).get(documentHeader) !== page.path) return null;
    const hint = await getReviewHostHint(page);
    if (!hint) return null;
    const { ReviewEntry } = await import("./entry");
    return <ReviewEntry path={page.path} hint={hint} />;
  } catch {
    return null;
  }
}
