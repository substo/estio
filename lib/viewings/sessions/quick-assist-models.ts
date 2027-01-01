import { QUICK_ASSIST, supportsIO } from "../../ai/model-policy";
import { resolveCrmWorkflowCapabilities } from "../../ai/crm-workflow-capabilities";
export type QuickAssistModelOption = { value: string; provider: string; model: string };
type SubscriptionCatalog = { defaultModel: string; models: { value: string }[] };
export function quickAssistModelOptions(providers: { google: readonly string[] | false; openai: readonly string[] | false; codex: SubscriptionCatalog | false }) {
    // Session auth/edition gates run before this helper. These flags must come
    // from the actual scoped resolvers, never generic connection availability.
    const sources = { google_api: { eligible: !!providers.google && providers.google.length > 0 }, openai_api: { eligible: !!providers.openai && providers.openai.length > 0 }, hosted_subscription: { eligible: !!providers.codex && providers.codex.models.length > 0 } };
    const canUse = (workflow: "live_assistant" | "live_transcription", source: "google_api" | "openai_api" | "hosted_subscription") =>
        resolveCrmWorkflowCapabilities({ app: "estio", workflow, sources }).routes.some(route => route.source === source && route.eligible);
    const assistant: QuickAssistModelOption[] = [];
    const transcribe: QuickAssistModelOption[] = [];
    if (providers.codex && canUse("live_assistant", "hosted_subscription")) {
        const { models, defaultModel } = providers.codex;
        for (const { value } of models) {
            if (!/^chatgpt_subscription:[a-zA-Z0-9][a-zA-Z0-9._:/@+-]*$/.test(value) || value.length > 120) continue;
            const option = { value, model: value.slice("chatgpt_subscription:".length), provider: "ChatGPT/Codex" };
            if (value === defaultModel) assistant.unshift(option);
            else assistant.push(option);
        }
    }
    if (canUse("live_assistant", "google_api")) {
        for (const model of QUICK_ASSIST.google) {
            if (!providers.google || !providers.google.includes(model) || !supportsIO(model, ["text"], "text")) continue;
            const option = { value: model, model, provider: "Google" };
            assistant.push(option); if (supportsIO(model, ["audio"], "text") && canUse("live_transcription", "google_api")) transcribe.push(option);
        }
    }
    if (canUse("live_assistant", "openai_api")) {
        const listed = new Set(providers.openai || []);
        for (const model of QUICK_ASSIST.openai) {
            const value = "openai:" + model;
            if (listed.has(value) && supportsIO(value, ["text"], "text")) assistant.push({ value, model, provider: "OpenAI API" });
        }
        if (canUse("live_transcription", "openai_api")) for (const model of QUICK_ASSIST.transcription) {
            const id = "openai:" + model;
            if (listed.has(id) && supportsIO(id, ["audio"], "text")) transcribe.push({ value: model, model, provider: "OpenAI API" });
        }
    }
    return { assistant, transcribe };
}
export function selectQuickAssistModel(options: QuickAssistModelOption[], requested: string = "automatic") {
    const option = requested === "automatic" ? options[0] : options.find(o => o.value === requested);
    if (!option) throw new Error("This model is unavailable. Select another model in Advanced.");
    return option;
}
