import { useCallback, useEffect, useRef, useState } from "react";
import { Conversation } from "@/lib/ghl/conversations";
import {
    getConversationChannelCapabilities,
} from "@/app/(main)/admin/conversations/actions";
import { type ComposerChannel } from "./use-conversation-composer-translation-preview";
import { deriveComposerInitialChannel } from "@/lib/conversations/channel-summary";
import {
    availableChannel,
    createDefaultChannelCapabilities,
    getBestAvailableDefaultChannel,
    getConversationContactIdentity,
    getFirstAvailableChannel,
    unavailableChannel,
    type ConversationChannelCapabilities,
} from "@/lib/conversations/channel-capabilities";

const CHANNEL_CAPABILITY_CACHE_PREFIX = "estio:conversation-channel-capabilities:v2";
const CHANNEL_CAPABILITY_CACHE_MAX_AGE_MS = 30 * 60 * 1000;
const CHANNEL_CAPABILITY_NEGATIVE_CACHE_MAX_AGE_MS = 30 * 1000;

export type WhatsAppEligibilityState =
    | { status: "checking" }
    | { status: "eligible" }
    | { status: "ineligible"; reason?: string }
    | { status: "unknown"; reason?: string };

export type SmsEligibilityState =
    | { status: "checking" }
    | { status: "eligible" }
    | { status: "ineligible"; reason?: string }
    | { status: "unknown"; reason?: string };

export function getInitialComposerChannel(
    conversation: Conversation | null,
    options: { smsRelayEnabled?: boolean } = {},
): ComposerChannel {
    return deriveComposerInitialChannel(conversation, options);
}

export function selectComposerChannelAfterCapabilityUpdate(args: {
    previousChannel: ComposerChannel;
    capabilities: ConversationChannelCapabilities;
    userSelectedChannel: boolean;
}): ComposerChannel {
    // Keep the intended iPhone line, even when another transport is available.
    const relay = args.capabilities.SMS_RELAY;
    if (args.previousChannel === "SMS_RELAY" && (args.userSelectedChannel || relay.status === "checking" || relay.reason === "sms_relay_offline" || relay.carrierDeviceId)) {
        return "SMS_RELAY";
    }
    if (args.userSelectedChannel) {
        return getFirstAvailableChannel(args.previousChannel, args.capabilities) || args.previousChannel;
    }

    return getBestAvailableDefaultChannel(args.capabilities)
        || getFirstAvailableChannel(args.previousChannel, args.capabilities)
        || args.previousChannel;
}

type CachedConversationChannelCapabilities = {
    savedAt: number;
    capabilities: ConversationChannelCapabilities;
};

export function getConversationChannelCapabilityCacheMaxAge(capabilities: ConversationChannelCapabilities) {
    // The label may be shown briefly while the new check runs. Sending
    // always verifies the displayed device and its last poll on the server.
    if (capabilities.SMS_RELAY.carrierDeviceId) return 10_000;
    if (capabilities.SMS_RELAY.reason === "sms_relay_offline") return 0;
    const whatsApp = capabilities.WhatsApp;
    if (whatsApp.reason === "unknown" || whatsApp.status === "unknown" || whatsApp.status === "checking") return 0;
    if (whatsApp.available) return CHANNEL_CAPABILITY_CACHE_MAX_AGE_MS;
    if (whatsApp.reason === "missing_phone" || whatsApp.reason === "masked_phone" || whatsApp.reason === "invalid_phone") {
        return CHANNEL_CAPABILITY_CACHE_MAX_AGE_MS;
    }
    return CHANNEL_CAPABILITY_NEGATIVE_CACHE_MAX_AGE_MS;
}

function getDefaultCapabilitiesForConversation(conversation: Conversation | null): ConversationChannelCapabilities {
    const defaults = createDefaultChannelCapabilities();
    if (!getConversationContactIdentity(conversation).hasEmail) {
        defaults.Email = unavailableChannel("missing_email", "Contact does not have an email address.");
    }
    return defaults;
}

export function deriveProvisionalConversationChannelCapabilities(
    conversation: Conversation | null,
    options: { smsRelayEnabled?: boolean } = {}
): ConversationChannelCapabilities {
    const capabilities = getDefaultCapabilitiesForConversation(conversation);
    const identity = getConversationContactIdentity(conversation);

    if (identity.hasEmail) {
        capabilities.Email = availableChannel();
    }

    // A phone number alone cannot identify the device or its carrier line.
    if (!options.smsRelayEnabled) {
        capabilities.SMS_RELAY = unavailableChannel("sms_relay_disabled");
    }

    const hasActualLatestWhatsAppMessage = !!conversation?.lastMessageId
        && conversation.lastMessageChannel === "WhatsApp";
    if (hasActualLatestWhatsAppMessage) {
        capabilities.WhatsApp = availableChannel();
    }

    return capabilities;
}

export function preserveEstablishedWhatsAppAvailability(
    capabilities: ConversationChannelCapabilities,
    provisionalCapabilities: ConversationChannelCapabilities,
): ConversationChannelCapabilities {
    if (!provisionalCapabilities.WhatsApp.available || capabilities.WhatsApp.available) {
        return capabilities;
    }

    if (
        capabilities.WhatsApp.reason === "whatsapp_number_not_found"
        || capabilities.WhatsApp.reason === "missing_phone"
        || capabilities.WhatsApp.reason === "masked_phone"
        || capabilities.WhatsApp.reason === "invalid_phone"
    ) {
        return capabilities;
    }

    return {
        ...capabilities,
        WhatsApp: provisionalCapabilities.WhatsApp,
    };
}

export function buildConversationChannelCapabilityCacheKey(
    conversation: Conversation | null | undefined,
    options: { smsRelayEnabled?: boolean } = {}
): string | null {
    if (!conversation?.id) return null;
    const phone = String(conversation.contactPhone || "").replace(/\D/g, "");
    const email = String(conversation.contactEmail || "").trim().toLowerCase();
    return [
        CHANNEL_CAPABILITY_CACHE_PREFIX,
        conversation.id,
        phone || "no-phone",
        email || "no-email",
        options.smsRelayEnabled ? "relay-on" : "relay-off",
    ].join(":");
}

export function isConversationChannelCapabilityCacheFresh(
    savedAt: number,
    now = Date.now(),
    maxAgeMs = CHANNEL_CAPABILITY_CACHE_MAX_AGE_MS
): boolean {
    return Number.isFinite(savedAt) && savedAt > 0 && savedAt <= now && now - savedAt <= maxAgeMs;
}

function getSessionStorage(): Storage | null {
    if (typeof window === "undefined") return null;
    return window.sessionStorage || null;
}

function readCachedCapabilities(cacheKey: string | null): ConversationChannelCapabilities | null {
    if (!cacheKey) return null;
    try {
        const raw = getSessionStorage()?.getItem(cacheKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as CachedConversationChannelCapabilities;
        if (!parsed.capabilities?.WhatsApp || !parsed.capabilities?.SMS_RELAY) return null;
        const maxAgeMs = getConversationChannelCapabilityCacheMaxAge(parsed.capabilities);
        if (!maxAgeMs || !isConversationChannelCapabilityCacheFresh(parsed.savedAt, Date.now(), maxAgeMs)) return null;
        return parsed.capabilities;
    } catch {
        return null;
    }
}

function writeCachedCapabilities(cacheKey: string | null, capabilities: ConversationChannelCapabilities) {
    if (!cacheKey) return;
    try {
        getSessionStorage()?.setItem(cacheKey, JSON.stringify({
            savedAt: Date.now(),
            capabilities,
        } satisfies CachedConversationChannelCapabilities));
    } catch {
        // Session storage is an optional UX cache.
    }
}

interface UseConversationComposerChannelArgs {
    checkDelivery?: boolean;
    conversation: Conversation | null;
    isUnavailable: boolean;
    smsRelayEnabled?: boolean;
}

export function useConversationComposerChannel({
    checkDelivery = true,
    conversation,
    isUnavailable,
    smsRelayEnabled = false,
}: UseConversationComposerChannelArgs) {
    const [selectedChannel, setSelectedChannel] = useState<ComposerChannel>(getInitialComposerChannel(conversation, { smsRelayEnabled }));
    const [capabilities, setCapabilities] = useState<ConversationChannelCapabilities>(() => {
        const provisional = deriveProvisionalConversationChannelCapabilities(conversation, { smsRelayEnabled });
        const cached = readCachedCapabilities(buildConversationChannelCapabilityCacheKey(conversation, { smsRelayEnabled }));
        return cached ? preserveEstablishedWhatsAppAvailability(cached, provisional) : provisional;
    });
    const [whatsAppEligibility, setWhatsAppEligibility] = useState<WhatsAppEligibilityState>({ status: "checking" });
    const [smsEligibility, setSmsEligibility] = useState<SmsEligibilityState>({ status: "checking" });
    const userSelectedChannelRef = useRef(false);

    useEffect(() => {
        userSelectedChannelRef.current = false;
        setSelectedChannel(getInitialComposerChannel(conversation, { smsRelayEnabled }));
    }, [conversation?.id, smsRelayEnabled]);

    useEffect(() => {
        if (!checkDelivery) return;
        if (!conversation?.id) {
            setSmsEligibility({ status: "unknown", reason: "No conversation selected." });
            setWhatsAppEligibility({ status: "unknown", reason: "No conversation selected." });
            setCapabilities(createDefaultChannelCapabilities());
            return;
        }

        let cancelled = false;
        const cacheKey = buildConversationChannelCapabilityCacheKey(conversation, { smsRelayEnabled });
        const cachedCapabilities = readCachedCapabilities(cacheKey);
        const provisionalCapabilities = deriveProvisionalConversationChannelCapabilities(conversation, { smsRelayEnabled });
        if (cachedCapabilities) {
            const reconciledCapabilities = preserveEstablishedWhatsAppAvailability(
                cachedCapabilities,
                provisionalCapabilities,
            );
            setCapabilities(reconciledCapabilities);
            setSmsEligibility(
                reconciledCapabilities.SMS.available || reconciledCapabilities.SMS_RELAY.available
                    ? { status: "eligible" }
                    : { status: "ineligible", reason: reconciledCapabilities.SMS.label || reconciledCapabilities.SMS_RELAY.label || undefined }
            );
            setWhatsAppEligibility(
                reconciledCapabilities.WhatsApp.available
                    ? { status: "eligible" }
                    : { status: "ineligible", reason: reconciledCapabilities.WhatsApp.label || undefined }
            );
            setSelectedChannel((prev) => selectComposerChannelAfterCapabilityUpdate({
                previousChannel: prev,
                capabilities: reconciledCapabilities,
                userSelectedChannel: userSelectedChannelRef.current,
            }));
        } else {
            setSmsEligibility({ status: "checking" });
            setWhatsAppEligibility({ status: "checking" });
            setCapabilities(provisionalCapabilities);
            setSelectedChannel((prev) => selectComposerChannelAfterCapabilityUpdate({
                previousChannel: prev,
                capabilities: provisionalCapabilities,
                userSelectedChannel: userSelectedChannelRef.current,
            }));
        }

        getConversationChannelCapabilities(conversation.id)
            .then((res) => {
                if (cancelled) return;

                if (!res?.success) {
                    if (res?.capabilities) {
                        setCapabilities(res.capabilities);
                    }
                    setSmsEligibility({ status: "unknown", reason: res?.reason });
                    setWhatsAppEligibility({ status: "unknown", reason: res?.reason });
                    return;
                }

                writeCachedCapabilities(cacheKey, res.capabilities);
                setCapabilities(res.capabilities);
                setSmsEligibility(
                    res.capabilities.SMS.available || res.capabilities.SMS_RELAY.available
                        ? { status: "eligible" }
                        : { status: "ineligible", reason: res.capabilities.SMS.label || res.capabilities.SMS_RELAY.label || undefined }
                );
                setWhatsAppEligibility(
                    res.capabilities.WhatsApp.available
                        ? { status: "eligible" }
                        : { status: "ineligible", reason: res.capabilities.WhatsApp.label || undefined }
                );
                setSelectedChannel((prev) => selectComposerChannelAfterCapabilityUpdate({
                    previousChannel: prev,
                    capabilities: res.capabilities,
                    userSelectedChannel: userSelectedChannelRef.current,
                }));
            })
            .catch((err) => {
                if (cancelled) return;
                console.error("Failed to check channel eligibility:", err);
                if (cachedCapabilities) return;
                setCapabilities(previous => ({
                    ...previous,
                    SMS_RELAY: unavailableChannel("unknown", "Could not verify the SMS device. Reload to check again."),
                }));
                if (getFirstAvailableChannel("SMS", provisionalCapabilities)) return;
                setSmsEligibility({ status: "unknown", reason: "Could not verify SMS availability." });
                setWhatsAppEligibility({ status: "unknown", reason: "Could not verify WhatsApp availability." });
            });

        return () => {
            cancelled = true;
        };
    }, [checkDelivery, conversation?.id, conversation?.contactEmail, conversation?.contactPhone, smsRelayEnabled]);

    const isWhatsAppDisabled = !capabilities.WhatsApp.available;
    const isSmsDisabled = !capabilities.SMS.available;
    const isSmsRelayDisabled = !capabilities.SMS_RELAY.available;
    const isEmailDisabled = !capabilities.Email.available;
    const selectedCapability = capabilities[selectedChannel];
    const channelSelectorTitle =
        selectedCapability?.available
            ? undefined
            : selectedCapability?.label || `${selectedChannel} is unavailable for this contact.`;
    const hasPendingChannelVerification = Object.values(capabilities).some((capability) =>
        capability.status === "checking"
    );
    const noAvailableChannelReason = getFirstAvailableChannel(selectedChannel, capabilities) || hasPendingChannelVerification
        ? null
        : "No send channel is available for this contact.";

    const selectChannel = useCallback((channel: ComposerChannel) => {
        if (isUnavailable) return;
        if (!capabilities[channel]?.available) return;
        userSelectedChannelRef.current = true;
        setSelectedChannel(channel);
    }, [capabilities, isUnavailable]);

    return {
        selectedChannel,
        selectChannel,
        whatsAppEligibility,
        smsEligibility,
        isWhatsAppDisabled,
        isSmsDisabled,
        isSmsRelayDisabled,
        isEmailDisabled,
        capabilities,
        channelSelectorTitle,
        noAvailableChannelReason,
    };
}
