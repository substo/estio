import "server-only";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { readLocalReleaseEvidence } from "./release-evidence";
import { publication } from "./release-publication";
import { samePublication } from "./review-document-evidence";
import type { ReadLaunchAdmission, ReservedNoteEvidence } from "./review-launch-evidence";
import { readReviewPublication } from "./review-publication-admission";

const origin = z.literal("https://estio.co");
const library = z.literal("/studio/library");
const actions = z.enum(["begin", "cancel", "collect", "exchange", "note"]);
const observed = z.object({
  request: z.instanceof(Request),
  generation: z.string().regex(/^[a-f0-9]{32}$/),
}).strict();
const route = observed.extend({
  method: z.literal("POST"), origin, routed: publication, activePort: z.union([z.literal(3001), z.literal(3002)]),
});
const ingress = z.union([
  route.extend({ originalTarget: z.literal("/api/build/review"), action: actions }),
  route.extend({ originalTarget: library, action: z.literal("render"), form: z.string().regex(/^reserved=[0-9a-f]{64}\r\n$/) }),
]);
const response = observed.extend({
  artifact: publication, view: z.literal("saved-sources"),
  scope: z.object({
    projectId: z.literal("estio-pilot"), reviewerId: z.string().min(1), locationId: z.string().min(1),
    environment: z.literal("production"), edition: z.literal("estio"), origin, routeTemplate: library,
  }).strict(),
});
const responder = z.union([
  response.extend({ action: actions }),
  response.extend({ action: z.literal("render"), initialDocument: z.literal(true) }),
]);

// Both readers must independently identify the current request from trusted
// server context. Never pass them the expected request, scope or publication.
// No app source exists yet. Capture remains a separate required Note reader.
export function servingReviewEvidence(request: Request, readIngress: () => z.infer<typeof ingress> | null,
  readResponder: () => z.infer<typeof responder> | null) {
  async function sample(...[scope, tx]: Parameters<ReadLaunchAdmission>) {
    try {
      const gate = await readReviewPublication(async () => {
        const local = await readLocalReleaseEvidence();
        return local.status === "local-match" ? local.current : null;
      }, tx);
      if (!gate) return null;

      // Sample synchronously after the admission lock and filesystem waits.
      // The handler request can disqualify an observation, never supply one.
      const input = ingress.parse(readIngress());
      const output = responder.parse(readResponder());
      if (request !== input.request || request !== output.request || request.signal.aborted ||
          request.method !== input.method || request.url !== input.origin + input.originalTarget ||
          request.headers.get("x-dearbuild-review-action") !== (input.action === "render" ? null : input.action) ||
          input.action !== output.action || !Object.isFrozen(scope) || !isDeepStrictEqual(output.scope, scope) ||
          input.generation !== gate.generation || output.generation !== gate.generation ||
          input.activePort !== (gate.serving.slot === "blue" ? 3001 : 3002) ||
          !samePublication(input.routed, gate.serving) || !samePublication(output.artifact, gate.serving)) return null;

      const common = { ...gate, origin: input.origin, method: input.method, routeTemplate: output.scope.routeTemplate,
        view: output.view };
      return { common, input, output };
    } catch {
      return null;
    }
  }

  const read: ReadLaunchAdmission = async (...args) => {
    const value = await sample(...args);
    if (!value) return null;
    const { common, input, output } = value;
    if (input.action === "note") return null;
    if (input.action !== "render") return { ...common, action: input.action, originalTarget: input.originalTarget };
    if (output.action !== "render") return null;
    return { ...common, action: input.action, originalTarget: input.originalTarget,
      initialDocument: output.initialDocument, form: input.form, rendered: output.artifact };
  };
  const readAdmission: ReservedNoteEvidence["readAdmission"] = async (...args) => {
    const value = await sample(...args);
    if (!value || value.input.action !== "note") return null;
    return { ...value.common, action: value.input.action, originalTarget: value.input.originalTarget };
  };
  return { read, readAdmission };
}
