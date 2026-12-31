import "server-only";
import { AiRoutingError, resolveLocationAiRoute, toStudioTextRoute, type StudioTextOperation } from "@/lib/ai/routing-service";
import type { AiConnectionKind } from "@/lib/ai/workflow-capabilities";
import type { StudioAccess } from "./access";
import { StudioCommandError } from "./command-error";
import { WEB_RESEARCH_UNAVAILABLE, type ResearchScope } from "./knowledge-consumer-policy";
import type { StudioTextProvider } from "./text-provider";

/** "My Mac subscription" may use Codex or Claude on the requester's own Mac and nothing else: never a hosted or paid step. */
export const MAC_SUBSCRIPTION_KINDS: readonly AiConnectionKind[] = ["device_codex", "device_claude"];

export async function resolveStudioTextCommand<T extends { provider: StudioTextProvider; researchScope?: ResearchScope }>(
  access: StudioAccess,
  operation: StudioTextOperation,
  command: T,
) {
  if (command.researchScope === "internal_and_web") {
    if (command.provider === "openai") throw new StudioCommandError("Choose a paired Mac route to use internet research.", 409);
    try {
      const decision = await resolveLocationAiRoute(access.locationId, "knowledge_web_research", { access,
        only: MAC_SUBSCRIPTION_KINDS });
      return { ...command, provider: "location_order" as const, confirmRoute: true, confirmSubscription: true, route: toStudioTextRoute(decision) };
    } catch (error) {
      if (error instanceof AiRoutingError) throw new StudioCommandError(WEB_RESEARCH_UNAVAILABLE, 409);
      throw error;
    }
  }
  try {
    if (command.provider === "openai") {
      const paid = await resolveLocationAiRoute(access.locationId, operation, { access, only: ["openai_key"] });
      if (!paid.candidates.length) throw new StudioCommandError(paid.stopReason ?? "Check OpenAI access and spending limits in AI settings.", 409);
      return command;
    }
    if (command.provider === "subscription") {
      // Admitted through the same ordered route as the Location order, limited to this Mac's subscriptions. A limit on Codex
      // (or Claude) moves the work to the other one before generation starts; it never reaches a paid API.
      const decision = await resolveLocationAiRoute(access.locationId, operation, { access, only: MAC_SUBSCRIPTION_KINDS });
      return { ...command, provider: "location_order" as const, confirmRoute: true, confirmSubscription: true, route: toStudioTextRoute(decision) };
    }
    const decision = await resolveLocationAiRoute(access.locationId, operation, { access });
    return { ...command, route: toStudioTextRoute(decision) };
  } catch (error) {
    if (error instanceof AiRoutingError) throw new StudioCommandError(error.message, error.status);
    throw error;
  }
}
