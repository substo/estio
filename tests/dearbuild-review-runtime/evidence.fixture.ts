import { createSecretKey } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { getAdminProject, projectIdOf } from "@/lib/build/project-access";
import { samePublication } from "@/lib/build/review-document-evidence";
import type { ReservedNoteEvidence } from "@/lib/build/review-launch-evidence";
import { servingReviewEvidence } from "@/lib/build/serving-review-evidence";
import { publication } from "@/lib/build/release-publication";
import { getStudioAccess } from "@/lib/studio/access";
import { artifact, template } from "./artifact.fixture";
import { ingress, mark, startup } from "./ingress.fixture";

const library = "/studio/library";
type Readers = Parameters<typeof servingReviewEvidence>;

const readIngress: Readers[1] = () => {
  const wire = ingress.getStore();
  if (!wire?.request) return null;
  const { request, activePort, generation, routed, action, originalTarget, form } = wire;
  const base = { request, activePort, generation, routed, method: "POST", origin: "https://estio.co" } as const;
  if (originalTarget === library && action === undefined) return { ...base, originalTarget, action: "render", form };
  if (originalTarget !== "/api/build/review" || !(action === "begin" || action === "collect" ||
      action === "cancel" || action === "exchange" || action === "note")) return null;
  return { ...base, originalTarget, action };
};

// Bind the selected template to this response before consuming the reservation.
// The route uses this same string for the HTML it sends to Chrome.
export function documentSource() {
  const { template: html, ...release } = JSON.parse(readFileSync("rendered.json", "utf8"));
  return { html, release: publication.parse(release) };
}

async function responder(request: Request, document?: ReturnType<typeof documentSource>): Promise<Readers[2]> {
  const loaded = startup();
  if (!loaded) return () => null;
  const generation = readFileSync("opening", "utf8");
  const actor = await getAdminProject();
  const access = actor && await getStudioAccess("private-location");
  if (!actor || !access || access.userId !== actor.clerkUserId || access.app !== "estio") return () => null;
  const scope = { projectId: projectIdOf(actor.project), reviewerId: actor.internalUserId, locationId: access.locationId,
    origin: "https://estio.co", edition: access.app, environment: "production", routeTemplate: library } as const;
  const action = request.headers.get("x-dearbuild-review-action");
  const base = { request, generation, scope, artifact: loaded, view: "saved-sources" } as const;
  return () => {
    const current = artifact(process.cwd());
    if (loaded.fingerprint !== current.fingerprint || loaded.buildId !== current.buildId) return null;
    if (document) {
      if (action || document.html !== template || !samePublication(document.release, loaded)) return null;
      return { ...base, action: "render", initialDocument: true };
    }
    if (action !== "begin" && action !== "collect" && action !== "cancel" && action !== "exchange" && action !== "note") return null;
    return { ...base, action };
  };
}

// Only the deliberate isolation test pairs live requests. No header selects it.
let pending: { request: Request; resolve: (other: Request) => void } | undefined;
function cross(request: Request) {
  return new Promise<Request>((resolve, reject) => {
    if (pending) {
      resolve(pending.request);
      pending.resolve(request);
      pending = undefined;
    } else {
      pending = { request, resolve };
      setTimeout(() => {
        if (pending?.request === request) {
          pending = undefined;
          reject(new Error("Missing concurrent fixture request"));
        }
      }, 4000).unref();
    }
  });
}

export async function dependencies(request: Request, document?: ReturnType<typeof documentSource>) {
  const key = createSecretKey(readFileSync("launch.key"));
  if (!ingress.getStore()) mark("rejected");
  const response = await responder(request, document).catch(() => () => null);
  const other = existsSync("cross") ? await cross(request) : null;
  const { read, readAdmission } = servingReviewEvidence(request, readIngress, () => {
    const value = response();
    if (!value || !other) return value;
    if (other !== request && value.request === request && ingress.getStore()?.request === request) {
      appendFileSync("cross", "swapped\n");
    }
    return { ...value, request: other };
  });
  const note: ReservedNoteEvidence = {
    readAdmission,
    async readCapture(req, scope) {
      if (req !== request || !req.bodyUsed || !Object.isFrozen(scope) || scope.reviewerId !== "private-admin" ||
          scope.locationId !== "private-location") return null;
      // The test observer records the exchange and draft before the first Note.
      return JSON.parse(readFileSync("capture.json", "utf8"));
    },
  };
  return { mode: "reserved", key, read, note } as const;
}
