"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { FormButton } from "@/components/form/button";
import { Switch } from "@/components/ui/switch";
import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
import type { PilotConsent } from "@/app/api/sms-relay/devices/initiate-pairing/issue";
import {
    getSmsRelayDevices,
    getSmsRelayStats,
    getSmsRelayToggle,
    toggleSmsRelay,
    type SmsRelayDevice,
    type SmsRelayStats,
} from "./actions";
import { formatLastSeen, getDeviceHeaderStatus } from "./device-header-status";
import { PhoneCard } from "./phone-card";
import { PairingModal } from "./pairing-modal";
import { RouteOrderSettings, type RouteOrder } from "./route-order";

function formatNetworkType(value: string | null | undefined): string {
    const normalized = String(value || "unknown").toLowerCase();
    if (normalized === "cellular") return "Mobile data";
    if (normalized === "wifi") return "Wi-Fi";
    return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

function formatBrowserStatus(value: string | null | undefined): string {
    const status = String(value || "disconnected").toLowerCase();
    if (status === "ready") return "WhatsApp session ready";
    if (["starting", "loading", "authenticated", "reconnecting"].includes(status)) {
        return "WhatsApp session restoring";
    }
    return "WhatsApp session unavailable";
}

type WhatsAppEgressStatus = {
    egressMode: "server" | "device_tunnel";
    browserStatus: string;
    gatewayUnavailable: boolean;
    tunnelStatus: "online" | "offline" | "unbound";
    binding: null | {
        order?: RouteOrder;
        device: {
            id: string;
            label: string;
            platform?: string | null;
            appVersion?: string | null;
            lastSeenAt?: string | null;
        };
        networkType?: string | null;
        lastConnectedAt?: string | null;
        lastSeenAt?: string | null;
        lastVerifiedAt?: string | null;
        reconnectGeneration?: number;
        lastReconnectRequestedAt?: string | null;
        lastReconnectAttemptedAt?: string | null;
        lastReconnectErrorCode?: string | null;
        lastDeviceRuntimeState?: string | null;
        batteryOptimizationIgnored?: boolean | null;
    };
    proof: null | {
        verifiedAt: string;
        networkType: string | null;
    };
    protectedSession: {
        enabled: boolean;
        ready: boolean;
        state: string;
    };
};

export function MobileDevices({ substo, tenantHost }: { substo: boolean; tenantHost: boolean }) {
    const [devices, setDevices] = useState<SmsRelayDevice[]>([]);
    const [stats, setStats] = useState<SmsRelayStats | null>(null);
    const [loading, setLoading] = useState(true);
    const [showPairing, setShowPairing] = useState(false);
    const headerPairButton = useRef<HTMLButtonElement>(null);
    const [loadError, setLoadError] = useState(false);
    const [toggleError, setToggleError] = useState(false);
    const [pilot, setPilot] = useState<PilotConsent | null>(null);
    const [enabled, setEnabled] = useState(false);
    const [togglingEnabled, setTogglingEnabled] = useState(false);
    const [, startTransition] = useTransition();
    const [tick, setTick] = useState(0);
    const [egressStatus, setEgressStatus] = useState<WhatsAppEgressStatus | null>(null);
    const [egressBusy, setEgressBusy] = useState(false);
    const [reconnectFeedback, setReconnectFeedback] = useState<string | null>(null);
    const [unlinkFeedback, setUnlinkFeedback] = useState<{ tone: "success" | "error"; message: string } | null>(null);
    const headerStatus = getDeviceHeaderStatus(devices, loading);

    const order = egressStatus?.binding?.order;
    const iphoneBound = egressStatus?.binding?.device.platform === "ios";
    const eligiblePhones = devices.filter(device => device.canBindWhatsApp);
    const switchRequiresDisable = egressStatus?.binding && eligiblePhones.some(phone =>
        phone.platform === "ios" && phone.id !== egressStatus.binding?.device.id);
    const refreshId = useRef(0);
    const reload = useCallback(() => {
        const generation = ++refreshId.current;
        startTransition(async () => {
            const data = await Promise.all([
                getSmsRelayDevices(),
                getSmsRelayStats().catch(() => null),
                getSmsRelayToggle(),
                fetch("/api/admin/whatsapp-egress/status", { cache: "no-store" })
                    .then((response) => response.ok ? response.json() : null).catch(() => null),
            ]).catch(() => null);
            if (generation !== refreshId.current) return;
            setLoading(false);
            if (!data || data[2].substo !== substo) {
                setDevices([]);
                setShowPairing(false);
                setLoadError(true);
                return;
            }
            const [devs, st, settings, egressResponse] = data;
            setLoadError(false);
            setDevices(devs.sort((a, b) => Number(b.paired) - Number(a.paired)));
            setStats(st);
            setEnabled(settings.enabled);
            setPilot(settings.pilot);
            setEgressStatus(egressResponse);
            setTick((t) => t + 1);
        });
    }, [substo]);

    useEffect(() => {
        reload();
        const interval = setInterval(reload, 15000);
        return () => { clearInterval(interval); refreshId.current++; };
    }, [reload]);

    // Phone data loads after the initial fragment navigation. Position the target after the list settles.
    useEffect(() => {
        if (loading || loadError) return;
        if (location.hash === "#sto-secure-delivery") document.getElementById("sto-secure-delivery")?.scrollIntoView();
    }, [loading, loadError]);

    const closePairing = useCallback(() => {
        setShowPairing(false);
        reload();
    }, [reload]);

    const handleToggle = () => {
        setToggleError(false);
        setTogglingEnabled(true);
        startTransition(async () => {
            try {
                setEnabled(await toggleSmsRelay(!enabled));
                reload();
            } catch {
                setToggleError(true);
            } finally {
                setTogglingEnabled(false);
            }
        });
    };

    const handleUnlink = (deviceId: string) => {
        startTransition(async () => {
            setUnlinkFeedback(null);
            try {
                const response = await fetch(`/api/sms-relay/devices/${encodeURIComponent(deviceId)}`, {
                    method: "DELETE",
                });
                const result = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(result?.error || "Unable to unlink the device");
                setUnlinkFeedback({
                    tone: "success",
                    message: result?.externalWarning
                        ? `Device unlinked. ${result.externalWarning}`
                        : "Device and linked WhatsApp session deactivated. Retained audit history was preserved.",
                });
                reload();
            } catch (error: any) {
                setUnlinkFeedback({ tone: "error", message: error?.message || "Unable to unlink the device" });
            }
        });
    };

    const bindWhatsAppEgress = async (deviceId: string) => {
        setEgressBusy(true);
        setReconnectFeedback(null);
        try {
            const response = await fetch("/api/admin/whatsapp-egress/bind", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ deviceId }),
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result?.error || "Failed to configure STO Secure Delivery");
        } catch (error: any) {
            setReconnectFeedback(error?.message || "Failed to configure STO Secure Delivery");
        } finally {
            reload();
            setEgressBusy(false);
        }
    };

    const unbindWhatsAppEgress = async () => {
        setEgressBusy(true);
        setReconnectFeedback(null);
        try {
            const response = await fetch("/api/admin/whatsapp-egress/bind", { method: "DELETE" });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result?.error || "Could not disable WhatsApp routing.");
            setReconnectFeedback(result.warning || "WhatsApp routing disabled.");
        } catch (error: any) {
            setReconnectFeedback(error?.message || "Could not disable WhatsApp routing.");
        } finally {
            reload();
            setEgressBusy(false);
        }
    };

    const reconnectWhatsAppEgress = async () => {
        setEgressBusy(true);
        setReconnectFeedback(null);
        try {
            const response = await fetch("/api/admin/whatsapp-egress/reconnect", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ requestId: crypto.randomUUID() }),
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result?.error || "Unable to request an STO reconnect.");
            setReconnectFeedback(
                iphoneBound ? "Reconnect requested. Keep the app open on the iPhone."
                : egressStatus?.binding?.lastSeenAt
                    && Date.now() - new Date(egressStatus.binding.lastSeenAt).getTime() < 120_000
                    ? "Reconnect requested. The phone should receive it within a few seconds."
                    : "Reconnect queued. The phone will apply it when its Estio control service checks in."
            );
            reload();
        } catch (error: any) {
            setReconnectFeedback(error?.message || "Unable to request an STO reconnect.");
        } finally {
            setEgressBusy(false);
        }
    };

    if (loadError) return <div className="fm-set-card">
        <p role="alert">Could not load mobile devices. Check your access and try again.</p>
        <div><FormButton variant="surface" onClick={reload}>Retry</FormButton></div>
    </div>;

    return <>
        <section className="fm-set-card" aria-labelledby="phones-title">
            <div className="fm-set-head-row">
                <div className="fm-set-head">
                    <h2 id="phones-title" className="fm-set-title">Paired phones</h2>
                    <p className="fm-meta" role="status">{headerStatus}</p>
                </div>
                <FormButton disabled={loading} ref={headerPairButton} variant="primary" onClick={() => setShowPairing(true)}>
                    {substo ? "Pair iPhone" : "Pair phone"}
                </FormButton>
            </div>
            {unlinkFeedback && <p role={unlinkFeedback.tone === "error" ? "alert" : "status"}
                className={unlinkFeedback.tone === "error" ? "text-form-danger" : "text-form-added-text"}>
                {unlinkFeedback.message}
            </p>}
            {!loading && !devices.length && <p className="fm-body">
                {substo ? "Pair your iPhone to approve SMS and optionally route WhatsApp Web traffic."
                    : "Pair an Android phone or iPhone to use SMS and network routing."}
            </p>}
            {devices.map(device => <PhoneCard key={device.id} device={device} substo={substo} smsEnabled={enabled} tick={tick}
                automatic={egressStatus?.binding?.device.id === device.id && order?.automatic}
                tunnel={egressStatus?.binding?.device.id === device.id ? order?.automatic ? order.mobileOnline ? "online" : "offline" : egressStatus.tunnelStatus : null}
                onUnlink={handleUnlink} onUpdated={reload} />)}
        </section>

        <section className="fm-set-card" aria-labelledby="sms-title">
            <div className="fm-set-row">
                <div className="fm-set-text">
                    <h2 id="sms-title" className="fm-set-title">SMS</h2>
                    <p className="fm-meta">{substo
                        ? "Approve each SMS on your iPhone. Incoming texts stay on the phone."
                        : "Send SMS from Conversations. Android can relay texts automatically. Standard iPhone pairings require approval for each SMS."}</p>
                </div>
                <div className="fm-set-control">
                    <span className="fm-meta">{loading ? "Checking…" : togglingEnabled ? "Saving…" : enabled ? "On" : "Off"}</span>
                    <Switch aria-label="SMS for paired phones" checked={enabled} disabled={loading || togglingEnabled}
                        onCheckedChange={handleToggle} />
                </div>
            </div>
            {toggleError && <p role="alert" className="text-form-danger">Could not change SMS. Try again.</p>}
            {stats && (stats.sent7d || stats.received7d || stats.failed7d || stats.pending) ? <p className="fm-meta">
                Last 7 days · {stats.sent7d} sent · {stats.received7d} received · {stats.failed7d} failed · {stats.pending} queued now
            </p> : null}
        </section>

        <section id="sto-secure-delivery" aria-labelledby="tunnel-title" className="fm-set-card scroll-mt-6">
            <div className="fm-set-head">
                <h2 id="tunnel-title" className="fm-set-title">Network tunnel</h2>
                <p className="fm-meta">Choose the network WhatsApp Web uses.
                    {" "}<Link className="fm-link" href="/settings/connections/whatsapp/linked-phone">Manage WhatsApp account</Link>
                </p>
                {!substo && !tenantHost && <p className="fm-meta">
                    Manage browser access separately in <Link className="fm-link" href={`${DEVICE_ROUTES.computer}?trends=1#trends-devices`}>Trends devices</Link>.
                </p>}
            </div>
            {order && egressStatus?.binding && <RouteOrderSettings key={order.id + order.epoch + order.policy}
                order={order} deviceId={egressStatus.binding.device.id} reload={reload} />}
            <p className="fm-body [overflow-wrap:anywhere]">
                {loading ? "Checking WhatsApp Web routing…"
                    : !egressStatus ? "WhatsApp Web routing status unavailable."
                    : !egressStatus.binding ? "No phone assigned for WhatsApp Web."
                    : `Assigned to ${egressStatus.binding.device.label}.`}
                {egressStatus?.gatewayUnavailable
                    ? " WhatsApp Web is unavailable. This iPhone needs an active gateway assignment."
                    : !order?.automatic && iphoneBound && " Keep the app open in the foreground on the iPhone."}
                {switchRequiresDisable && " Disable the current route before selecting another iPhone."}
                {!loading && egressStatus && !egressStatus.binding && !eligiblePhones.length &&
                    " Pair a phone with WhatsApp Web enabled first."}
            </p>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
                {egressStatus?.binding && (
                    <span style={egressStatus.tunnelStatus === "online" ? styles.badge.online : styles.badge.offline}>
                        <span style={egressStatus.tunnelStatus === "online" ? styles.dot.online : styles.dot.offline} />
                        {egressStatus.tunnelStatus === "online" ? "STO relay online" : "STO relay offline"}
                    </span>
                )}
                {egressStatus?.binding && (
                    <span style={egressStatus.browserStatus === "ready" ? styles.badge.online : styles.badge.pending}>
                        <span style={egressStatus.browserStatus === "ready" ? styles.dot.online : styles.dot.pending} />
                        {formatBrowserStatus(egressStatus.browserStatus)}
                    </span>
                )}
                <select
                    aria-label="STO Secure Delivery device"
                    disabled={egressBusy || !egressStatus || !eligiblePhones.length}
                    value={egressStatus?.binding?.device?.id || ""}
                    onChange={(event) => event.target.value && void bindWhatsAppEgress(event.target.value)}
                    style={{ ...styles.input, margin: 0, width: 300, maxWidth: "100%" }}
                >
                    <option value="">Select a paired phone…</option>
                    {eligiblePhones.map((device) => (
                        <option key={device.id} value={device.id} disabled={Boolean(egressStatus?.binding &&
                            device.platform === "ios" && device.id !== egressStatus.binding.device.id)}>
                            {device.label}{device.platform === "ios" ? " (iPhone)" : ""}
                        </option>
                    ))}
                </select>
                {egressStatus?.binding && !order?.automatic && (!iphoneBound || egressStatus.tunnelStatus === "online") && (
                    <button
                        style={styles.btnSm.primary}
                        disabled={egressBusy}
                        onClick={() => void reconnectWhatsAppEgress()}
                    >
                        {egressBusy ? "Requesting…" : "Reconnect STO"}
                    </button>
                )}
                {egressStatus?.binding && (
                    <button style={styles.btnSm.ghost} disabled={egressBusy} onClick={() => void unbindWhatsAppEgress()}>
                        Disable
                    </button>
                )}
            </div>
            {reconnectFeedback && (
                <p role="status" className="px-4 pb-3 text-sm text-form-muted">{reconnectFeedback}</p>
            )}
            {egressStatus?.binding && (
                <div style={styles.egressBody}>
                    <div style={{
                        ...styles.routeBanner,
                        ...(egressStatus.tunnelStatus === "online"
                            && egressStatus.browserStatus === "ready"
                            && egressStatus.protectedSession.ready
                            ? {}
                            : { background: "var(--form-notice-bg)", borderColor: "var(--form-notice-bg)" }),
                    }}>
                        <span style={{
                            fontWeight: 700,
                            color: egressStatus.tunnelStatus === "online"
                                && egressStatus.browserStatus === "ready"
                                && egressStatus.protectedSession.ready
                                ? "var(--form-added-text)"
                                : "var(--form-notice)",
                        }}>
                            {egressStatus.tunnelStatus === "online" && egressStatus.browserStatus === "ready"
                                && egressStatus.protectedSession.ready
                                ? order?.route === "server" ? "Server fallback" : "STO Ready"
                                : "STO not ready"}
                        </span>
                        <span style={{ color: "var(--form-muted)" }}>
                            {egressStatus.gatewayUnavailable ? "The gateway has not authorized this route."
                                : egressStatus.tunnelStatus !== "online"
                                ? `The app cannot reach the relay. Last relay heartbeat: ${formatLastSeen(egressStatus.binding.lastSeenAt || null)}.`
                                : order?.automatic ? "Automatic routing is enabled. The active network appears above."
                                : egressStatus.browserStatus === "ready" && egressStatus.protectedSession.ready
                                    ? "Messages use the phone’s network and protected WhatsApp session. There is no server fallback."
                                    : "The phone is online. The protected WhatsApp Web session is unavailable."}
                        </span>
                    </div>
                    <details>
                        <summary className="fm-h4 cursor-pointer">Connection details</summary>
                        <div style={styles.proofGrid}>
                            <div style={styles.proofItem}>
                                <span style={styles.proofLabel}>Assigned phone</span>
                                <span style={styles.proofValue}>{egressStatus.binding?.device.label || "No device selected"}</span>
                                <span style={styles.proofHint}>
                                    {egressStatus.binding?.device.appVersion
                                        ? `App version ${egressStatus.binding.device.appVersion}`
                                        : "Use a user-defined alias to identify this device"}
                                </span>
                            </div>
                            <div style={styles.proofItem}>
                                <span style={styles.proofLabel}>Active network</span>
                                <span style={styles.proofValue}>{formatNetworkType(egressStatus.proof?.networkType || egressStatus.binding?.networkType)}</span>
                                <span style={styles.proofHint}>The network used for the protected WhatsApp route</span>
                            </div>
                            <div style={styles.proofItem}>
                                <span style={styles.proofLabel}>Protected session</span>
                                <span style={{ ...styles.proofValue, color: egressStatus.protectedSession.ready ? "var(--form-added-text)" : "var(--form-notice)" }}>
                                    {egressStatus.protectedSession.ready ? "Encrypted and verified" : "Not verified"}
                                </span>
                                <span style={styles.proofHint}>
                                    {egressStatus.protectedSession.ready
                                        ? "Encrypted profile storage and exclusive runtime ownership are active"
                                        : "STO will not report ready until both protections are active"}
                                </span>
                            </div>
                            <div style={styles.proofItem}>
                                <span style={styles.proofLabel}>Last route verification</span>
                                <span style={{ ...styles.proofValue, color: egressStatus.proof ? "var(--form-added-text)" : "var(--form-notice)" }}>
                                    {egressStatus.proof ? formatLastSeen(egressStatus.proof.verifiedAt) : "No verified send yet"}
                                </span>
                                <span style={styles.proofHint}>Confirmed traffic on the current route</span>
                            </div>
                            {iphoneBound ? (
                                <div style={styles.proofItem}>
                                    <span style={styles.proofLabel}>iPhone access</span>
                                    <span style={styles.proofValue}>Foreground only</span>
                                    <span style={styles.proofHint}>Open {substo ? "Substo" : "Estio"} only when you need the iPhone network.</span>
                                </div>
                            ) : (
                                <div style={styles.proofItem}>
                                    <span style={styles.proofLabel}>Android background access</span>
                                    <span style={{
                                        ...styles.proofValue,
                                        color: egressStatus.binding.batteryOptimizationIgnored ? "var(--form-added-text)" : "var(--form-notice)",
                                    }}>
                                        {egressStatus.binding.batteryOptimizationIgnored ? "Unrestricted" : "Not confirmed"}
                                    </span>
                                    <span style={styles.proofHint}>
                                        Unrestricted battery access helps the STO relay recover while the phone is unattended
                                    </span>
                                </div>
                            )}
                        </div>
                    </details>
                </div>
            )}
        </section>

        {showPairing && <PairingModal substo={substo} restoreFocus={() => headerPairButton.current?.focus()}
            enabled={enabled} pilot={pilot} devices={devices} onClose={closePairing} onPaired={closePairing} />}
    </>;
}

const styles = {
    egressBody: {
        minWidth: 0,
        borderTop: "1px solid var(--form-line)",
    } as React.CSSProperties,
    routeBanner: {
        display: "flex",
        alignItems: "center",
        gap: 10,
        flexWrap: "wrap",
        margin: "16px 0",
        padding: "10px 12px",
        borderRadius: 8,
        background: "var(--form-added-bg)",
        border: "1px solid var(--form-line)",
        fontSize: 12,
    } as React.CSSProperties,
    proofGrid: {
        marginTop: 12,
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(min(210px, 100%), 1fr))",
        gap: 12,
    } as React.CSSProperties,
    proofItem: {
        display: "flex",
        flexDirection: "column",
        gap: 3,
        padding: 12,
        borderRadius: 8,
        background: "var(--form-soft)",
        border: "1px solid var(--form-line)",
        minWidth: 0,
    } as React.CSSProperties,
    proofLabel: { fontSize: 12, color: "var(--form-muted)", fontWeight: 500 } as React.CSSProperties,
    proofValue: { fontSize: 13, color: "var(--form-ink)", fontWeight: 650, overflowWrap: "anywhere" } as React.CSSProperties,
    proofHint: { fontSize: 11, color: "var(--form-muted)" } as React.CSSProperties,

    badge: {
        online: {
            display: "inline-flex", alignItems: "center", gap: 6,
            background: "var(--form-added-bg)", color: "var(--form-added-text)",
            border: "1px solid var(--form-line)", borderRadius: 20,
            fontSize: 12, fontWeight: 600, padding: "3px 10px",
            width: "fit-content",
        } as React.CSSProperties,
        offline: {
            display: "inline-flex", alignItems: "center", gap: 6,
            background: "var(--form-soft)", color: "var(--form-muted)",
            border: "1px solid var(--form-line)", borderRadius: 20,
            fontSize: 12, fontWeight: 600, padding: "3px 10px",
            width: "fit-content",
        } as React.CSSProperties,
        pending: {
            display: "inline-flex", alignItems: "center", gap: 6,
            background: "var(--form-notice-bg)", color: "var(--form-notice)",
            border: "1px solid var(--form-notice-bg)", borderRadius: 20,
            fontSize: 12, fontWeight: 600, padding: "3px 10px",
            width: "fit-content",
        } as React.CSSProperties,
    },
    dot: {
        online: { width: 7, height: 7, borderRadius: "50%", background: "var(--form-added-text)", position: "relative" as const } as React.CSSProperties,
        offline: { width: 7, height: 7, borderRadius: "50%", background: "var(--form-line)" } as React.CSSProperties,
        pending: { width: 7, height: 7, borderRadius: "50%", background: "var(--form-notice)" } as React.CSSProperties,
    },

    btnSm: {
        primary: {
            background: "var(--form-ink)", color: "var(--form-surface)", border: "none",
            borderRadius: 6, padding: "6px 12px", fontSize: 12,
            fontWeight: 600, cursor: "pointer",
        } as React.CSSProperties,
        ghost: {
            background: "var(--form-surface)", color: "var(--form-muted)",
            border: "1px solid var(--form-line)", borderRadius: 6,
            padding: "6px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer",
        } as React.CSSProperties,
    },
    input: { minWidth: 0, borderRadius: 8, padding: "10px", fontSize: 14, color: "var(--form-ink)", background: "var(--form-surface)" },
};
