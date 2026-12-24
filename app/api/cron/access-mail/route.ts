import { verifyCronAuthorization } from "@/lib/cron/auth";
import { sweep } from "@/lib/access/mail";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const auth = verifyCronAuthorization(request);
  if (!auth.ok) return auth.response;
  const result = await sweep();
  return Response.json(result, { status: result.failed ? 503 : 200 });
}
