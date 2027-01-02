"use client";

import { MOBILE_TUNNEL_HREF } from "@/lib/settings/device-routes";
import { useEffect, useState } from "react";
import { formatStudioTime } from "@/lib/studio/format-time";
import Link from "next/link";
import { ChevronRight, Clock3, Loader2, ShieldAlert, ShieldCheck, Smartphone, Wifi } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { StoSecureDeliveryStatus } from "@/lib/device-tunnel/sto-secure-delivery";

const READY_POLL_MS = 30_000;
const RECOVERY_POLL_MS = 5_000;

export function StoSecureDeliveryIndicator({ active }: { active: boolean }) {
    const [status, setStatus] = useState<StoSecureDeliveryStatus | null>(null);

    useEffect(() => {
        if (!active) return;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;

        const load = async () => {
            try {
                const response = await fetch("/api/admin/conversations/whatsapp-web-bridge-status", {
                    method: "GET",
                    cache: "no-store",
                });
                const payload = await response.json().catch(() => null);
                if (cancelled) return;
                if (response.status === 403 || response.status === 401) {
                    setStatus(null);
                    return;
                }
                if (!cancelled && response.ok && payload?.sto) {
                    const nextStatus = payload.sto as StoSecureDeliveryStatus;
                    setStatus(nextStatus);
                    timer = setTimeout(load, nextStatus.state === "ready" ? READY_POLL_MS : RECOVERY_POLL_MS);
                    return;
                }
            } catch {
                // Keep the most recent verified state during a transient UI poll failure.
            }
            if (!cancelled) timer = setTimeout(load, RECOVERY_POLL_MS);
        };

        void load();
        const onFocus = () => void load();
        window.addEventListener("focus", onFocus);
        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
            window.removeEventListener("focus", onFocus);
        };
    }, [active]);

    if (!active || !status?.configured) return null;

    const recovering = status.state === "reconnecting" || status.state === "session_restoring";
    const ready = status.state === "ready";
    const Icon = ready ? ShieldCheck : recovering ? Loader2 : ShieldAlert;
    const network = status.networkType === "wifi"
        ? "Wi-Fi"
        : status.networkType === "cellular"
            ? "mobile data"
            : status.networkType || "Connection checking";
    const lastHeartbeat = status.lastSeenAt
        ? formatStudioTime(status.lastSeenAt)
        : "Not yet recorded";

    return (
        <Popover>
            <PopoverTrigger asChild>
                <button
                    type="button"
                    className={cn(
                        "inline-flex h-7 max-w-[210px] items-center gap-1.5 rounded-md border px-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                        ready
                            ? "border-[color:color-mix(in_srgb,var(--form-added-text)_40%,transparent)] bg-form-added-bg text-form-added-text hover:bg-form-added-bg"
                            : recovering
                                ? "border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] bg-form-notice-bg text-form-notice hover:bg-form-notice-bg"
                                : "border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)] bg-form-removed-bg text-form-danger hover:bg-form-removed-bg"
                    )}
                    aria-label={`${status.label}. Click to learn about STO Secure Delivery.`}
                >
                    <Icon className={cn("h-3 w-3 shrink-0", recovering && "animate-spin")} />
                    <span className="truncate">{status.label}</span>
                    <ChevronRight className="h-3 w-3 shrink-0 opacity-60" />
                </button>
            </PopoverTrigger>
            <PopoverContent
                side="top"
                align="start"
                sideOffset={8}
                className="w-[min(360px,calc(100vw-2rem))] p-0"
            >
                <div className="border-b bg-[color:color-mix(in_srgb,var(--form-soft)_80%,var(--form-surface))] p-4">
                    <div className="flex items-start gap-3">
                        <span className={cn(
                            "mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
                            ready
                                ? "bg-form-added-bg text-form-added-text"
                                : recovering
                                    ? "bg-form-notice-bg text-form-notice"
                                    : "bg-form-removed-bg text-form-danger"
                        )}>
                            <Icon className={cn("h-4 w-4", recovering && "animate-spin")} />
                        </span>
                        <div className="min-w-0">
                            <div className="text-sm font-semibold text-form-ink">STO Secure Delivery</div>
                            <div className={cn(
                                "mt-1 text-xs font-semibold",
                                ready ? "text-form-added-text" : recovering ? "text-form-notice" : "text-form-danger"
                            )}>
                                {status.label}
                            </div>
                        </div>
                    </div>
                </div>

                <div className="space-y-4 p-4 text-xs text-form-body">
                    <p className="leading-relaxed">
                        {status.automatic ? status.detail : <>Your WhatsApp message is sent through your connected STO device, using that
                        device&apos;s internet connection and protected WhatsApp session.</>}
                    </p>

                    <div className={cn(
                        "rounded-md border px-3 py-2 leading-relaxed",
                        ready
                            ? "border-[color:color-mix(in_srgb,var(--form-added-text)_40%,transparent)] bg-form-added-bg text-form-added-text"
                            : recovering
                                ? "border-[color:color-mix(in_srgb,var(--form-notice)_40%,transparent)] bg-form-notice-bg text-form-notice"
                                : "border-[color:color-mix(in_srgb,var(--form-danger)_40%,transparent)] bg-form-removed-bg text-form-danger"
                    )}>
                        {status.detail}
                    </div>

                    <div className="space-y-2 rounded-md border border-form-line bg-form-surface p-3">
                        <div className="flex items-center gap-2">
                            <Smartphone className="h-3.5 w-3.5 shrink-0 text-form-muted" />
                            <span className="text-form-muted">Device</span>
                            <span className="ml-auto max-w-[180px] truncate font-medium text-form-ink">
                                {status.deviceAlias || "Connected STO device"}
                            </span>
                        </div>
                        <div className="flex items-center gap-2">
                            <Wifi className="h-3.5 w-3.5 shrink-0 text-form-muted" />
                            <span className="text-form-muted">Connection</span>
                            <span className="ml-auto font-medium text-form-ink">{network}</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-form-muted" />
                            <span className="text-form-muted">WhatsApp session</span>
                            <span className="ml-auto font-medium text-form-ink">
                                {status.protectedSession ? "Protected" : "Being verified"}
                            </span>
                        </div>
                        <div className="flex items-center gap-2">
                            <Clock3 className="h-3.5 w-3.5 shrink-0 text-form-muted" />
                            <span className="text-form-muted">Last relay heartbeat</span>
                            <span className="ml-auto max-w-[180px] truncate font-medium text-form-ink">
                                {lastHeartbeat}
                            </span>
                        </div>
                    </div>

                    <p className="leading-relaxed text-form-muted">
                        {status.automatic ? "If the selected devices disconnect, WhatsApp can use the server IP." : <>If the device disconnects, messages wait safely. Estio will not switch them
                        to a server internet connection.</>}
                    </p>

                    <Link
                        href={MOBILE_TUNNEL_HREF}
                        className="flex items-center justify-between rounded-md border border-form-line px-3 py-2.5 font-semibold text-form-ink transition-colors hover:bg-form-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        <span>View STO settings and device</span>
                        <ChevronRight className="h-3.5 w-3.5 text-form-muted" />
                    </Link>
                </div>
            </PopoverContent>
        </Popover>
    );
}
