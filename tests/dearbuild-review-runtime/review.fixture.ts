import { POST as production } from "@/app/api/build/review/route";
import { handleReviewPost } from "@/lib/build/review-post";
import { dependencies } from "./evidence.fixture";
import { enterRoute, mark } from "./ingress.fixture";

export async function POST(request: Request) {
  enterRoute(request);
  if (process.env.REVIEW_FIXTURE !== "reserved") {
    mark("null");
    return production(request);
  }
  mark("route");
  return handleReviewPost(request, await dependencies(request));
}
