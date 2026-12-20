import { createHash } from "node:crypto";
import { nodeSpec } from "../contract";
import decisions from "./decisions.json";
import features from "./features.json";
import { setupDecision, setupFeature } from "./setup-api";

export const pilotSourceRevision = "7809b1699e73761241a32f4151f6e4c2692d011a";
const prefix = "pilot-20261220-";
const featureList = features.map(({ id, ...feature }) => setupFeature.parse({ ...feature, id: prefix + id }));
const decisionList = decisions.map(({ id, subject, ...decision }) => {
  const entry = setupDecision.parse({ ...decision, id: prefix + id, subjectId: prefix + subject });
  if (!featureList.some(feature => feature.id === entry.subjectId && (feature.app === "both" || feature.app === entry.app)))
    throw new Error("Pilot decision scope must match a catalog feature");
  return entry;
});

export const pilotCatalog = {
  features: featureList,
  decisions: decisionList,
  digest: createHash("sha256").update(JSON.stringify([pilotSourceRevision, featureList, decisionList])).digest("hex"),
  release: pilotSourceRevision,
};

export function pilotNodeSpec(feature: typeof featureList[number], actorId: string, at: string) {
  const { name, app, area, purpose, observed, source, docs, aliases } = feature;
  return nodeSpec.parse({
    name, app, product: area === "CRM" ? "crm" : area === "Studio" ? "studio" : "shared",
    kind: "feature", purpose, intent: purpose, journey: observed, observed,
    sourceRefs: [source, docs], sourceRevision: pilotSourceRevision, freshness: "unknown", checks: [],
    naming: "owner", coverage: "confirmed",
    productIdentity: { version: 1, primaryArea: area, confirmations: [{ revision: 1, actorId, at, aliases, priorKeys: [] }] },
  });
}
