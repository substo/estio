import { redirectLegacyBuild } from "@/lib/build/access";

export function GET(request: Request) {
  return redirectLegacyBuild(request, "/dearbuild/design");
}
