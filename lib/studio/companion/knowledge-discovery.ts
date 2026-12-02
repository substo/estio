import {
  discoveryInstructions, discoverySchema, discoverySnapshot, KNOWLEDGE_DISCOVERY_PROMPT, readDiscoveryResult,
} from "../knowledge-discovery-policy";
import { StudioJobError, type StudioJobHandler } from "../worker/handlers";
import { localRoute, runLocalRoute, type LocalRouteDeps } from "./route";

export function createKnowledgeDiscoveryHandler(deps: LocalRouteDeps & { deviceId: string; enabled: () => boolean }): StudioJobHandler {
  return async (job, { signal }) => {
    if (!deps.enabled()) throw new StudioJobError("local_policy", "Discovery needs processing on your Mac.", false);
    const snapshot = discoverySnapshot.safeParse(job.payload.snapshot);
    const route = localRoute(job, { deviceId: deps.deviceId });
    if (job.payload.promptVersion !== KNOWLEDGE_DISCOVERY_PROMPT || !snapshot.success || !route?.steps.length) {
      throw new StudioJobError("invalid_job_payload", "Unsupported Knowledge Discovery request.", false);
    }
    const result = await runLocalRoute(route.steps, deps, signal, (adapter, { model }) => adapter.generate({
      workflowContext: "knowledge_discovery", model, signal, webSearch: true, timeoutMs: 180_000, maxResultBytes: 27000,
      prompt: discoveryInstructions + "\n\nSubject context: " + JSON.stringify(snapshot.data),
      jsonSchema: discoverySchema, validate: readDiscoveryResult,
    }), () => {
      throw new StudioJobError("discovery_execution_stopped", "Discovery stopped without validated sources. Run Find more sources to try again.", false);
    });
    if (!result) throw new StudioJobError("subscription_capacity", "No admitted Mac subscription was available.", false);
    return { discoverySources: readDiscoveryResult(result.value).sources, provider: result.provider, model: result.model ?? "native-default" };
  };
}
