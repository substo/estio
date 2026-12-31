/**
 * Operator-initiated test for the native adapters. This consumes subscription allowance.
 * Fixed fictional inputs only. No account data, saved settings, live queue or paid fallback.
 */
import { randomUUID } from "node:crypto";
import { createLocalTextAdapter } from "../lib/studio/companion/providers";
import { createReplySetupHandler } from "../lib/studio/companion/reply-setup";
import { readNativeUsage } from "../lib/studio/companion/native-usage";
import { replyCompletion, replyPrompt, stockReplyCase } from "../lib/studio/reply-device-policy";

async function main() {
  const [permission, app, provider, ...extra] = process.argv.slice(2);
  if (
    permission !== "--use-subscription" ||
    (app !== "estio" && app !== "substo") ||
    (provider !== "codex" && provider !== "claude") ||
    extra.length
  ) {
    throw Error(
      "Run only with approval: tsx scripts/test-reply-subscription.ts --use-subscription estio|substo codex|claude",
    );
  }
  const adapter = createLocalTextAdapter(provider);
  const info = await adapter.readiness(undefined, { listModels: false });
  if (!info.ready) throw Error("The selected subscription is not ready.");
  const deviceId = randomUUID();
  const handler = createReplySetupHandler({
    deviceId,
    // Only the two synthetic jobs below exist here. This process has no Studio credentials.
    queue: { extend: async (_, worker) => worker === "native-fixture" },
    configVersion: () => 1,
    enabled: () => true,
    adapter: (selected) => {
      if (selected !== provider) throw Error("Unexpected adapter");
      return adapter;
    },
    usage: () => readNativeUsage(),
  });
  const profile =
    app === "estio"
      ? { business: "Fictional home rentals agency", audience: "Renters", tone: "Short and calm. No greeting." }
      : {
          business: "Fictional cooking channel",
          audience: "Potential partners",
          tone: "Warm, concise. Open with Thanks.",
        };
  const sample = stockReplyCase(app, app === "estio" ? "agency" : "creator");
  let savedStyle: string | undefined;
  for (const operation of ["style", "rehearsal"] as const) {
    const requestId = randomUUID();
    const result = replyCompletion.parse(
      await handler(
        {
          kind: "studio.reply_setup",
          id: requestId,
          location_id: "fictional",
          created_by_clerk_user_id: "fixture",
          lease_token: randomUUID(),
          attempts: 1,
          max_attempts: 1,
          device_id: deviceId,
          payload: {
            app,
            requestId,
            operation,
            consent: true,
            deviceId,
            configVersion: 1,
            profileVersion: 1,
            rulesVersion: 1,
            routingVersion: 1,
            profile: { ...profile, savedStyle },
            provider,
            model: null,
            promptVersion: replyPrompt,
            sampleId: sample.id,
            expiresAt: new Date(Date.now() + 120000).toISOString(),
          },
        },
        { workerId: "native-fixture", signal: AbortSignal.timeout(105000) },
      ),
    );
    if (result.executionUsage.provider !== provider || result.executionUsage.funding !== "subscription")
      throw Error("Unexpected route");
    if ("style" in result.output) savedStyle = result.output.style;
    console.log(
      JSON.stringify({
        app,
        provider,
        operation,
        model: result.executionUsage.model,
        sample: sample.sample,
        output: result.output,
      }),
    );
  }
}
main().catch((error) => {
  console.error(error?.code || "Native check stopped. Verify the selected subscription and usage before retrying.");
  process.exitCode = 1;
});
