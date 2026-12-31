export const SETTINGS_DOMAINS = {
    LOCATION_BUSINESS: "location.business",
    LOCATION_ONBOARDING: "location.onboarding",
    LOCATION_PUBLIC_SITE: "location.public_site",
    LOCATION_AUTOMATION: "location.automation",
    LOCATION_AI: "location.ai",
    LOCATION_INTEGRATIONS: "location.integrations",
    LOCATION_CRM: "location.crm",
    LOCATION_MAC_REPLIES: "location.mac_replies",
    LOCATION_CUSTOMER_ANSWERS: "location.customer_answers",
    LOCATION_REPLIES: "location.replies",
    USER_CRM: "user.crm",
    USER_GOOGLE_INTEGRATIONS: "user.integrations.google",
    USER_MICROSOFT_INTEGRATIONS: "user.integrations.microsoft",
    USER_OPENAI_INTEGRATIONS: "user.integrations.openai",
    USER_CHATGPT_SUBSCRIPTION_INTEGRATIONS: "user.integrations.chatgpt_subscription",
    USER_AI_PREFERENCES: "user.ai_preferences",
} as const;

export type SettingsDomain = typeof SETTINGS_DOMAINS[keyof typeof SETTINGS_DOMAINS];

export const SETTINGS_SECRET_KEYS = {
    GOOGLE_AI_API_KEY: "google_ai_api_key",
    OPENAI_API_KEY: "openai_api_key",
    FISH_API_KEY: "fish_api_key",
    ELEVENLABS_API_KEY: "elevenlabs_api_key",
    FAL_API_KEY: "fal_api_key",
    REPLICATE_API_KEY: "replicate_api_key",
    BFL_API_KEY: "bfl_api_key",
    IDEOGRAM_API_KEY: "ideogram_api_key",
    STABILITY_API_KEY: "stability_api_key",
    CHATGPT_CODEX_ACCESS_TOKEN: "chatgpt_codex_access_token",
    CHATGPT_CODEX_AUTH_CACHE: "chatgpt_codex_auth_cache",
    WHATSAPP_ACCESS_TOKEN: "whatsapp_access_token",
    WHATSAPP_WEBHOOK_SECRET: "whatsapp_webhook_secret",
    TWILIO_AUTH_TOKEN: "twilio_auth_token",
    CRM_PASSWORD: "crm_password",
    GOOGLE_ACCESS_TOKEN: "google_access_token",
    GOOGLE_REFRESH_TOKEN: "google_refresh_token",
    GOOGLE_SYNC_TOKEN: "google_sync_token",
    OUTLOOK_ACCESS_TOKEN: "outlook_access_token",
    OUTLOOK_REFRESH_TOKEN: "outlook_refresh_token",
    OUTLOOK_PASSWORD: "outlook_password",
    OUTLOOK_SESSION_COOKIES: "outlook_session_cookies",
} as const;

export type SettingsSecretKey = typeof SETTINGS_SECRET_KEYS[keyof typeof SETTINGS_SECRET_KEYS];
