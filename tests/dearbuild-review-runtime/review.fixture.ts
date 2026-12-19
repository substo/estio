import { POST as production } from "@/app/api/build/review/route";
import { handleReviewPost } from "@/lib/build/review-post";
import { dependencies } from "./evidence.fixture";
import { mark } from "./ingress.fixture";

export async function POST(request: Request) {
  if (process.env.REVIEW_FIXTURE !== "reserved") {
    mark("null");
    return production(request);
  }
  mark("route");
  return handleReviewPost(request, dependencies(request));
}
