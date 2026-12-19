import { handleReviewPost } from "@/lib/build/review-post";

export async function POST(request: Request) {
  // Keep note saves closed until the server can attest the original Library document.
  return handleReviewPost(request, null);
}
