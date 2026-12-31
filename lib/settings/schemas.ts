import { macPermission } from "@/lib/studio/mac-reply-policy";
import { customerAnswersSchema } from "@/lib/conversations/customer-answers";
import { businessProfileSchema } from "@/lib/business-profile/schema";
import { onboardingStateSchema } from "@/lib/onboarding/state";
import { brandProfileSchema } from "@/lib/brand-profile/schema";
import { z } from "zod";
import { storedAutomationSettingsSchema } from "../studio/automation-policy";
import { SETTINGS_DOMAINS, type SettingsDomain } from "./constants";
import { AiAutomationConfigSchema } from "@/lib/ai/automation/config";
import { contactProfileVerificationConfigSchema } from "@/lib/ai/contact-profile-verification/config";
import { GEMINI_FLASH_LITE_LATEST_ALIAS, GEMINI_FLASH_LATEST_ALIAS, GEMINI_FLASH_STABLE_FALLBACK } from "@/lib/ai/models";
import { DEFAULT_REPLY_LANGUAGE, normalizeReplyLanguage } from "@/lib/ai/reply-language-options";
import { aiRoutingSettingsSchema } from "@/lib/ai/routing";

const nullableTrimmedString = z.string().trim().nullish().transform((v) => v ?? null);
const hexColor = z.string().regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "Expected hex color");
const optionalHexColor = hexColor.optional().nullable();
const defaultReplyLanguageSchema = z.string().trim().nullish().transform((value, ctx) => {
    const normalized = normalizeReplyLanguage(value);
    if (value != null && String(value).trim() && !normalized) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Expected a valid reply language code",
        });
        return z.NEVER;
    }
    return normalized || DEFAULT_REPLY_LANGUAGE;
});

const requirementsIntelligenceSchema = z.object({
    mode: z.enum(["off", "manual_only", "new_activity", "daily_and_new_activity"]).default("manual_only"),
    model: z.string().trim().min(1).default(GEMINI_FLASH_LATEST_ALIAS),
    allowedPropertyDomains: z.array(z.string().trim().min(1)).default([]),
    activityDebounceMinutes: z.number().int().min(0).max(24 * 60).default(24 * 60),
    autoReprocessCampaignCandidates: z.boolean().default(true),
    lastRun: z.unknown().nullable().optional(),
}).passthrough().default({});

const navLinkSchema: z.ZodType<any> = z.lazy(() => z.object({
    id: z.string().optional(),
    label: z.string().trim().min(1),
    href: z.string().trim().min(1),
    type: z.enum(["page", "custom", "category"]).optional(),
    children: z.array(navLinkSchema).optional(),
}).passthrough());

// Logo image URLs and brand colours are business facts (Business profile); the theme keeps logo text and layout.
const logoSchema = z.object({
    textTop: nullableTrimmedString,
    textBottom: nullableTrimmedString,
}).passthrough();

const themeSchema = z.object({
    backgroundColor: optionalHexColor,
    textColor: optionalHexColor,
    headerStyle: z.enum(["transparent", "solid"]).default("transparent"),
    menuStyle: z.enum(["side", "top"]).default("side"),
    logo: logoSchema.default({}),
}).passthrough();

// Website settings: layout only. Business details live in the Business profile (location.business); name, time zone
// and domain on Location. Menus (formerly location.navigation) and page content (formerly location.content) live here.
const publicSiteSchema = z.object({
    theme: themeSchema,
    navLinks: z.array(navLinkSchema).default([]),
    footerLinks: z.array(navLinkSchema).default([]),
    legalLinks: z.array(navLinkSchema).default([]),
    footerDisclaimer: nullableTrimmedString,
    menuStyle: z.enum(["side", "top"]).optional(),
    publicListingEnabled: z.boolean().optional(),
    heroContent: z.unknown().optional(),
    homeSections: z.array(z.unknown()).optional(),
    favoritesConfig: z.unknown().optional(),
    searchConfig: z.unknown().optional(),
    submissionsConfig: z.unknown().optional(),
    minPrice: z.number().int().nonnegative().nullable().optional(),
    maxPrice: z.number().int().nonnegative().nullable().optional(),
    defaultCity: nullableTrimmedString.optional(),
    defaultRegion: nullableTrimmedString.optional(),
    allowedTypes: nullableTrimmedString.optional(),
    siteTitle: nullableTrimmedString.optional(),
}).passthrough();

const aiSchema = z.object({
    aiPreset: z.enum(["balanced", "lowest_cost", "best_quality", "custom"]).default("balanced"),
    googleAiModel: z.string().trim().min(1).default(GEMINI_FLASH_LATEST_ALIAS),
    googleAiModelDraft: z.string().trim().min(1).default(GEMINI_FLASH_LATEST_ALIAS),
    googleAiModelExtraction: z.string().trim().min(1).default(GEMINI_FLASH_LATEST_ALIAS),
    googleAiModelDesign: z.string().trim().min(1).default(GEMINI_FLASH_LATEST_ALIAS),
    googleAiModelTranscription: z.string().trim().min(1).default(GEMINI_FLASH_STABLE_FALLBACK),
    googleAiModelTranslation: z.string().trim().min(1).default(GEMINI_FLASH_LITE_LATEST_ALIAS),
    openAiTextModel: nullableTrimmedString,
    defaultReplyLanguage: defaultReplyLanguageSchema,
    precisionRemoveEnabled: z.boolean().default(false),
    brandVoice: nullableTrimmedString,
    brandProfile: brandProfileSchema.nullable().optional(),
    outreachConfig: z.object({
        enabled: z.boolean().default(false),
        visionIdPrompt: nullableTrimmedString,
        icebreakerPrompt: nullableTrimmedString,
        qualifierPrompt: nullableTrimmedString,
    }).passthrough().default({}),
    automationConfig: AiAutomationConfigSchema.default({}),
    requirementsIntelligence: requirementsIntelligenceSchema,
    contactProfileVerification: contactProfileVerificationConfigSchema,
    whatsappTranscriptOnDemandEnabled: z.boolean().default(false),
    whatsappTranscriptRetentionDays: z.union([z.literal(30), z.literal(90), z.literal(365)]),
    whatsappTranscriptVisibility: z.union([z.literal("team"), z.literal("admin_only")]).default("team"),
    viewingSessionRetentionDays: z.union([z.literal(30), z.literal(90), z.literal(365)]).default(90),
    viewingSessionTranscriptVisibility: z.union([z.literal("team"), z.literal("admin_only")]).default("team"),
    viewingSessionAiDisclosureRequired: z.boolean().default(true),
    viewingSessionAiDisclosureVersion: z.string().trim().min(1).default("v1"),
    viewingSessionRawAudioStorageEnabled: z.boolean().default(false),
    viewingSessionTranslationModel: nullableTrimmedString,
    viewingSessionInsightsModel: nullableTrimmedString,
    viewingSessionSummaryModel: nullableTrimmedString,
    /** Ordered AI fallback chain and per-task models shared by Estio and Studio (lib/ai/routing.ts). */
    aiRouting: aiRoutingSettingsSchema.optional(),
}).passthrough();

const locationIntegrationsSchema = z.object({
    whatsappBusinessAccountId: nullableTrimmedString,
    whatsappPhoneNumberId: nullableTrimmedString,
    // The webhook verify token is an encrypted secret (whatsapp_webhook_secret), not a document field.
    twilioAccountSid: nullableTrimmedString,
    twilioWhatsAppFrom: nullableTrimmedString,
}).passthrough();

const locationCrmSchema = z.object({
    crmUrl: nullableTrimmedString,
    crmEditUrlPattern: nullableTrimmedString,
    crmLeadUrlPattern: nullableTrimmedString,
    publicListingUrlMode: z.enum(["ESTIO", "LEGACY_EXTERNAL"]).default("ESTIO"),
    legacyPublicListingUrlPattern: nullableTrimmedString,
    crmSchema: z.unknown().nullable().optional(),
    crmLeadSchema: z.unknown().nullable().optional(),
    legacyCrmLeadEmailEnabled: z.boolean().default(false),
    legacyCrmLeadEmailSenders: z.array(z.string()).default([]),
    legacyCrmLeadEmailSenderDomains: z.array(z.string()).default([]),
    legacyCrmLeadEmailSubjectPatterns: z.array(z.string()).default([]),
    legacyCrmLeadEmailPinConversation: z.boolean().default(true),
    legacyCrmLeadEmailAutoProcess: z.boolean().default(false),
    legacyCrmLeadEmailAutoDraftFirstContact: z.boolean().default(false),
}).passthrough();

const userCrmSchema = z.object({
    crmUsername: nullableTrimmedString,
}).passthrough();

const userGoogleSchema = z.object({
    googleSyncEnabled: z.boolean().default(false),
    googleSyncDirection: nullableTrimmedString,
    googleAutoSyncEnabled: z.boolean().default(false),
    googleAutoSyncLeadCapture: z.boolean().default(false),
    googleAutoSyncContactForm: z.boolean().default(false),
    googleAutoSyncWhatsAppInbound: z.boolean().default(false),
    googleAutoSyncMode: z.enum(["LINK_ONLY", "LINK_OR_CREATE"]).default("LINK_ONLY"),
    googleAutoSyncPushUpdates: z.boolean().default(false),
    googleTasklistId: nullableTrimmedString,
    googleTasklistTitle: nullableTrimmedString,
    googleCalendarId: nullableTrimmedString,
    googleCalendarTitle: nullableTrimmedString,
}).passthrough();

const userMicrosoftSchema = z.object({
    outlookSyncEnabled: z.boolean().default(false),
    outlookSubscriptionId: nullableTrimmedString,
    outlookSubscriptionExpiry: z.string().datetime().nullable().optional(),
    outlookAuthMethod: nullableTrimmedString,
    outlookEmail: nullableTrimmedString,
    outlookSessionExpiry: z.string().datetime().nullable().optional(),
}).passthrough();

const userOpenAiSchema = z.object({
    enabled: z.boolean().default(false),
    defaultTextModel: nullableTrimmedString,
}).passthrough();

const userChatGptSubscriptionSchema = z.object({
    enabled: z.boolean().default(false),
    preferMyConnection: z.boolean().default(false),
    credentialKind: z.enum(["managed_chatgpt"]).nullable().optional(),
    emailMasked: nullableTrimmedString,
    planType: nullableTrimmedString,
    verifiedAt: nullableTrimmedString,
    health: z.enum(["connected", "needs_attention", "disconnected"]).default("disconnected"),
    defaultTextModel: nullableTrimmedString,
}).passthrough();

const userAiPreferencesSchema = z.object({
    propertyMatchCampaignModel: nullableTrimmedString,
}).passthrough();

export const replySetupSchema = z.object({
    role: z.enum(["agency", "business", "creator", "product", "mixed", "other"]),
    profileVersion: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
}).strict();

export const replyRulesSchema = z.object({
    setup: replySetupSchema.optional(),
    enabled: z.boolean(),
    style: z.string().max(2000),
    disabledSkills: z.array(z.string().max(64)).max(32),
    instructions: z.record(z.string().max(64), z.string().max(2000)),
    followUpDays: z.number().int().min(0).max(30),
}).strict();

export const SETTINGS_DOMAIN_SCHEMAS: Record<SettingsDomain, z.ZodTypeAny> = {
    [SETTINGS_DOMAINS.LOCATION_BUSINESS]: businessProfileSchema,
    [SETTINGS_DOMAINS.LOCATION_ONBOARDING]: onboardingStateSchema,
    [SETTINGS_DOMAINS.LOCATION_PUBLIC_SITE]: publicSiteSchema,
    [SETTINGS_DOMAINS.LOCATION_AUTOMATION]: storedAutomationSettingsSchema,
    [SETTINGS_DOMAINS.LOCATION_AI]: aiSchema,
    [SETTINGS_DOMAINS.LOCATION_INTEGRATIONS]: locationIntegrationsSchema,
    [SETTINGS_DOMAINS.LOCATION_MAC_REPLIES]: macPermission,
    [SETTINGS_DOMAINS.LOCATION_CUSTOMER_ANSWERS]: customerAnswersSchema,
    [SETTINGS_DOMAINS.LOCATION_REPLIES]: replyRulesSchema,
    [SETTINGS_DOMAINS.LOCATION_CRM]: locationCrmSchema,
    [SETTINGS_DOMAINS.USER_CRM]: userCrmSchema,
    [SETTINGS_DOMAINS.USER_GOOGLE_INTEGRATIONS]: userGoogleSchema,
    [SETTINGS_DOMAINS.USER_MICROSOFT_INTEGRATIONS]: userMicrosoftSchema,
    [SETTINGS_DOMAINS.USER_OPENAI_INTEGRATIONS]: userOpenAiSchema,
    [SETTINGS_DOMAINS.USER_CHATGPT_SUBSCRIPTION_INTEGRATIONS]: userChatGptSubscriptionSchema,
    [SETTINGS_DOMAINS.USER_AI_PREFERENCES]: userAiPreferencesSchema,
};

export function validateSettingsPayload<T>(domain: SettingsDomain, payload: T): T {
    const schema = SETTINGS_DOMAIN_SCHEMAS[domain];
    if (!schema) {
        throw new Error(`No settings schema registered for domain: ${domain}`);
    }
    return schema.parse(payload);
}
