"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Languages, Mic, Radio } from "lucide-react";
import { toast } from "sonner";
import { FormButton, type FormButtonVariant } from "@/components/form/button";
import {
    VIEWING_SESSION_KINDS,
    VIEWING_SESSION_MODES,
    VIEWING_SESSION_PARTICIPANT_MODES,
    VIEWING_SESSION_QUICK_START_SOURCES,
    VIEWING_SESSION_SPEECH_MODES,
} from "@/lib/viewings/sessions/types";

type Props = {
    label: string;
    locationId?: string | null;
    contactId?: string | null;
    primaryPropertyId?: string | null;
    viewingId?: string | null;
    sessionKind?: string;
    mode?: string;
    quickStartSource?: string;
    variant?: "default" | "outline" | "secondary" | "ghost";
    size?: "default" | "sm" | "lg" | "icon";
    className?: string;
    icon?: "mic" | "radio" | "languages";
};

const FORM_VARIANT: Record<NonNullable<Props["variant"]>, FormButtonVariant> = { default: "primary", outline: "surface", secondary: "secondary", ghost: "ghost" };

function getDefaultSpeechMode(sessionKind: string) {
    if (sessionKind === VIEWING_SESSION_KINDS.listenOnly) {
        return VIEWING_SESSION_SPEECH_MODES.listenOnly;
    }
    if (sessionKind === VIEWING_SESSION_KINDS.twoWayInterpreter) {
        return VIEWING_SESSION_SPEECH_MODES.continuous;
    }
    return VIEWING_SESSION_SPEECH_MODES.pushToTalk;
}

function getDefaultLiveMode(sessionKind: string) {
    if (sessionKind === VIEWING_SESSION_KINDS.twoWayInterpreter) {
        return VIEWING_SESSION_MODES.assistantLiveTranslate;
    }
    return VIEWING_SESSION_MODES.assistantLiveToolHeavy;
}

export function QuickAssistStartButton({
    label,
    locationId,
    contactId,
    primaryPropertyId,
    viewingId,
    sessionKind = VIEWING_SESSION_KINDS.twoWayInterpreter,
    mode,
    quickStartSource = VIEWING_SESSION_QUICK_START_SOURCES.global,
    variant = "default",
    size = "sm",
    className,
    icon = "mic",
}: Props) {
    const router = useRouter();
    const [pending, startTransition] = useTransition();

    const handleClick = () => {
        startTransition(async () => {
            try {
                const response = await fetch("/api/viewings/sessions/quick-start", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        locationId: locationId || undefined,
                        mode: mode || getDefaultLiveMode(sessionKind),
                        sessionKind,
                        participantMode: VIEWING_SESSION_PARTICIPANT_MODES.agentOnly,
                        speechMode: getDefaultSpeechMode(sessionKind),
                        quickStartSource,
                        entryPoint: quickStartSource,
                        contactId: contactId || undefined,
                        primaryPropertyId: primaryPropertyId || undefined,
                        viewingId: viewingId || undefined,
                    }),
                });
                const payload = await response.json().catch(() => null);
                if (!response.ok || !payload?.success || !payload?.sessionId) {
                    toast.error(payload?.error || "Failed to start Live Assist session.");
                    return;
                }
                router.push(`/admin/live-assist/sessions/${payload.sessionId}`);
                router.refresh();
            } catch (error: any) {
                toast.error(error?.message || "Failed to start Live Assist session.");
            }
        });
    };

    const Icon = icon === "languages" ? Languages : icon === "radio" ? Radio : Mic;
    return (
        <FormButton
            variant={FORM_VARIANT[variant]}
            size={size === "sm" ? "sm" : "md"}
            className={className}
            onClick={handleClick}
            loading={pending}
            icon={<Icon aria-hidden="true" />}
        >
            {label}
        </FormButton>
    );
}
