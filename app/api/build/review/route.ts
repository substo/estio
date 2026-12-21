import { reportedReviewMode, reviewEnabled, reviewHeaders } from "@/lib/auth/dearbuild-review-http";
import { handleReviewPost } from "@/lib/build/review-post";

export async function POST(request: Request) {
  const mode = reportedReviewMode();
  if (!reviewEnabled() || mode === "closed") return new Response(null, {status:404,headers:reviewHeaders});
  if (mode === "reported") {
    const { reportedPost } = await import("@/lib/build/reported-runtime");
    return reportedPost(request);
  }
  return handleReviewPost(request, null);
}
