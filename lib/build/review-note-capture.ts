import "server-only";
import { z } from "zod";
import { reviewEnabled } from "../auth/dearbuild-review-http";
import { BuildForbidden } from "./project-access";

// A dependency contract only. The server must independently check the live
// saved-source view in this tab, its captured artifact and the serving process.
// Supply a request-bound local reader. Never source either record from the POST.
const publication = z.object({
  revision: z.string().regex(/^[0-9a-f]{40}$/),
  buildId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  at: z.string().datetime({ offset: true }),
  slot: z.enum(["blue", "green"]),
}).strict();

const evidence = z.object({
  routeTemplate: z.literal("/studio/library"),
  view: z.literal("saved-sources"),
  serving: publication,
  captured: publication,
}).strict();

export type VerifyLibraryCapture = (scope: Readonly<{
  projectId: string;
  reviewerId: string;
  locationId: string;
  origin: "https://estio.co";
  environment: "production";
  edition: "estio";
  routeTemplate: "/studio/library";
}>) => Promise<z.infer<typeof evidence> | null>;

type Publication = z.infer<typeof publication>;

function matches(a: Publication, b: Publication) {
  return a.revision === b.revision && a.buildId === b.buildId && a.fingerprint === b.fingerprint &&
    a.at === b.at && a.slot === b.slot;
}

export async function bindLibraryCapture(verify: VerifyLibraryCapture, scope: Parameters<VerifyLibraryCapture>[0]) {
  const target = Object.freeze(scope);
  async function current() {
    // Parsing detaches both records even if the reader reuses a mutable object.
    const { serving, captured } = evidence.parse(await verify(target));
    if (!reviewEnabled() || !matches(serving, captured)) throw new BuildForbidden();
    return serving;
  }
  const release = await current();
  return { release, async recheck() {
    if (!matches(release, await current())) throw new BuildForbidden();
  } };
}
