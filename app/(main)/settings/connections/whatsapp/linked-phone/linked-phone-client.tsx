"use client";

import { MOBILE_TUNNEL_HREF } from "@/lib/settings/device-routes";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ChevronDown, CircleAlert, Loader2, QrCode, RefreshCw, Unplug } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useToast } from "@/components/ui/use-toast";
import {
    clearWhatsAppWebBridge,
    connectWhatsAppWebBridge,
    disconnectWhatsAppWebBridge,
    getLinkedPhoneSettings,
    restartWhatsAppWebBridge,
    setWhatsAppWebBridgeDefault,
} from "../actions";
import { getFriendlyLinkedPhoneStatus, linkedPhoneRefreshMs, shouldRefreshLinkedPhone, type FriendlyLinkedPhoneStatus } from "../linked-phone-status";
import { WhatsAppNav } from "../whatsapp-nav";
import { SettingsPage } from "../../../_components/settings-ui";

type Settings = Awaited<ReturnType<typeof getLinkedPhoneSettings>>;

function friendlyTime(value: string | null | undefined) {
    if (!value) return "Not yet";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Unknown";
    const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
    if (seconds < 60) return "Just now";
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
    return date.toLocaleString();
}

function statusBadgeClass(tone: FriendlyLinkedPhoneStatus["tone"]) {
    if (tone === "success") return "bg-form-added-bg text-form-added-text";
    if (tone === "warning") return "bg-form-notice-bg text-form-notice";
    if (tone === "error") return "bg-form-removed-bg text-form-danger";
    return "";
}

export function LinkedPhoneClient() {
    const [settings, setSettings] = useState<Settings | null>(null);
    const [busyAction, setBusyAction] = useState<string | null>(null);
    const [announcement, setAnnouncement] = useState("");
    const [technicalOpen, setTechnicalOpen] = useState(false);
    const { toast } = useToast();

    const request = useRef(0);
    const loadSettings = useCallback(async () => {
        const version = ++request.current;
        try {
            const next = await getLinkedPhoneSettings();
            if (version === request.current) {
                setSettings(next);
                setAnnouncement("");
            }
        } catch (error) {
            if (version === request.current) {
                setSettings(null);
                setAnnouncement("Unable to check WhatsApp.");
            }
            throw error;
        }
    }, []);

    useEffect(() => {
        void loadSettings().catch(() => undefined);
        return () => { ++request.current; };
    }, [loadSettings]);

    // Poll only while visible. A failed read clears both the QR and any previous success.
    useEffect(() => {
        if (busyAction || (!settings && !announcement) || (settings && !shouldRefreshLinkedPhone(settings))) return;
        let pending = false;
        let timer: number;
        let stopped = false;
        const refresh = async () => {
            if (stopped || pending || document.hidden) return;
            window.clearTimeout(timer);
            pending = true;
            try {
                await loadSettings();
            } catch {
                if (!stopped) timer = window.setTimeout(refresh, 5000);
            } finally { pending = false; }
        };
        timer = window.setTimeout(refresh, settings ? linkedPhoneRefreshMs(settings) : 5000);
        document.addEventListener("visibilitychange", refresh);
        window.addEventListener("focus", refresh);
        return () => {
            stopped = true;
            window.clearTimeout(timer);
            document.removeEventListener("visibilitychange", refresh);
            window.removeEventListener("focus", refresh);
        };
    }, [settings, announcement, busyAction, loadSettings]);

    const runAction = async (name: string, action: (locationId: string) => Promise<unknown>, successMessage: string) => {
        if (!settings) return;
        ++request.current;
        setBusyAction(name);
        setAnnouncement("");
        try {
            const result = await action(settings.locationId) as { success?: boolean; error?: string } | undefined;
            if (result?.success === false) throw new Error(result.error || "The connection service could not complete this action.");
            await loadSettings();
            setAnnouncement(successMessage);
            toast({ title: successMessage });
        } catch (error: any) {
            await loadSettings().catch(() => undefined);
            const message = error?.message || "The WhatsApp connection could not be updated.";
            setAnnouncement(message);
            toast({ title: "Connection update failed", description: message, variant: "destructive" });
        } finally {
            setBusyAction(null);
        }
    };

    if (!settings) {
        if (announcement) return <Alert><AlertTitle>Unable to check WhatsApp</AlertTitle><AlertDescription>
            <Button onClick={() => loadSettings().catch(() => setAnnouncement("Unable to load WhatsApp."))}>Check connection</Button>
        </AlertDescription></Alert>;
        return <div className="flex min-h-72 items-center justify-center" role="status" aria-label="Loading WhatsApp connection"><Loader2 className="h-8 w-8 animate-spin" /></div>;
    }

    const appName = settings.substo ? "Substo" : "Estio";
    const status = getFriendlyLinkedPhoneStatus(settings);
    const session = settings.webBridgeSession;
    const diagnostics = settings.webBridgeDiagnostics;
    const connected = status.label === "Connected";
    const needsRestart = status.label === "Disconnected" || diagnostics?.status === "failed" || diagnostics?.status === "stale_worker";
    const route = settings.activeRoute === "computer" ? "Mac" : settings.activeRoute === "mobile" ? "Mobile" :
        settings.activeRoute === "server" ? "Server" : null;
    const block = settings.linkedPhoneBlock;
    const qrVisible = !block && status.label === "Scan required" && Boolean(session?.qrCode);
    const scanned = status.label === "Finishing link" || status.label === "Saving login";
    const showProgress = !block && (scanned || connected || qrVisible || status.label === "Preparing QR code"
        || (settings.savedLogin && status.label === "Reconnecting" && !needsRestart));
    const progress = connected ? 4 : settings.savedLogin && !qrVisible ? 3 : scanned ? 2 : 0;
    const check = { label: "Check connection", name: "check", run: () => runAction("check", async () => undefined, "Connection checked") };

    const primaryAction = block || (!needsRestart && !connected && status.label !== "Not connected") ? check : !connected
        ? needsRestart && session
            ? { label: "Try reconnecting", name: "restart", run: () => runAction("restart", restartWhatsAppWebBridge, "Reconnection started") }
            : qrVisible
                ? check
                : { label: "Connect WhatsApp", name: "connect", run: () => runAction("connect", connectWhatsAppWebBridge, "QR connection started") }
        : !session?.isDefaultOutbound
            ? { label: "Use this phone for messages", name: "default", run: () => runAction("default", setWhatsAppWebBridgeDefault, "This phone is now used for WhatsApp messages") }
            : check;

    return (
        <SettingsPage title={connected || settings.savedLogin ? "Linked phone" : "Connect your WhatsApp phone"} lead={connected || settings.savedLogin ? "Manage the WhatsApp account for this location." : "Use your existing WhatsApp account."} crumbs={[{ label: "Connections", href: "/settings/connections" }, { label: "WhatsApp", href: "/settings/connections/whatsapp" }, { label: "Linked phone" }]}>
            <WhatsAppNav linkedOnly={settings.substo} />
            <p className="sr-only" role="status" aria-live="polite">{announcement}</p>

            <div className="max-w-3xl">
                <Card className="border-form-line">
                    <CardHeader>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <CardTitle>Phone connection</CardTitle>
                            <Badge className={statusBadgeClass(status.tone)} variant={status.tone === "neutral" ? "outline" : "default"}>{status.label.replaceAll("Estio", appName)}</Badge>
                        </div>
                        <div role="status" aria-live="polite">
                            <CardDescription>{status.description.replaceAll("Estio", appName)}</CardDescription>
                        </div>
                    </CardHeader>
                    <CardContent className="space-y-5">
                        {showProgress && (
                            <ol aria-label="WhatsApp connection progress" className="grid gap-3 text-sm sm:grid-cols-4">
                                {["QR code scanned", "WhatsApp authenticated", "Connection secured", "Connected"].map((label, index) => (
                                    <li key={label} aria-current={index === progress ? "step" : undefined}
                                        className="flex items-center gap-2 leading-snug">
                                        {index < progress ? (
                                            <><CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" /><span className="sr-only">Complete. </span></>
                                        ) : (
                                            <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-xs">{index + 1}</span>
                                        )}
                                        {label}
                                    </li>
                                ))}
                            </ol>
                        )}
                        {block && <Button asChild variant="outline"><Link href={MOBILE_TUNNEL_HREF}>View mobile network tunnel</Link></Button>}
                        {!qrVisible && (connected || settings.savedLogin) && <dl className="grid gap-3 sm:grid-cols-2">
                            <div className="rounded-md border p-3">
                                <dt className="text-xs text-muted-foreground">{connected ? "Connected phone" : "Saved phone"}</dt>
                                <dd className="mt-1 font-medium">{session?.phone || "Not shown yet"}</dd>
                            </div>
                            <div className="rounded-md border p-3">
                                <dt className="text-xs text-muted-foreground">Last connected or seen</dt>
                                <dd className="mt-1 font-medium">{friendlyTime(session?.lastSeenAt || session?.lastReadyAt)}</dd>
                            </div>
                        </dl>}
                        {route && <p className="text-sm text-muted-foreground">Current network · {route}</p>}

                        {qrVisible && (
                            <div className="flex flex-col items-center gap-3 rounded-lg border bg-muted/30 p-4 text-center">
                                <p className="text-sm">Open WhatsApp on the phone. Choose Settings → <strong>Linked devices</strong> → <strong>Link a device</strong>.</p>
                                <img src={session?.qrCode} alt="QR code for linking this WhatsApp phone" className="aspect-square w-80 max-w-full rounded bg-white p-3" />
                                <p className="text-sm text-muted-foreground">Keep this page open while you scan. The code refreshes when the service creates a new one.</p>
                            </div>
                        )}

                        {!block && !connected && needsRestart && session?.lastError && (
                            <Alert variant="destructive">
                                <CircleAlert className="h-4 w-4" aria-hidden="true" />
                                <AlertTitle>Connection needs attention</AlertTitle>
                                <AlertDescription>Check the phone connection before trying again.</AlertDescription>
                            </Alert>
                        )}

                        <div className="flex flex-wrap gap-2">
                            <Button type="button" className="min-h-11" onClick={primaryAction.run} disabled={Boolean(busyAction)}>
                                {busyAction === primaryAction.name ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : primaryAction.name === "connect" ? <QrCode className="mr-2 h-4 w-4" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                                {primaryAction.label}
                            </Button>
                            {!block && session && (
                                <Button type="button" variant="outline" className="min-h-11" onClick={() => runAction("disconnect", disconnectWhatsAppWebBridge, "Phone disconnected")} disabled={Boolean(busyAction)}>
                                    <Unplug className="mr-2 h-4 w-4" aria-hidden="true" />Disconnect
                                </Button>
                            )}
                            {!block && session && (
                                <AlertDialog>
                                    <AlertDialogTrigger asChild>
                                        <Button type="button" variant="outline" className="min-h-11" disabled={Boolean(busyAction)}>Forget this phone</Button>
                                    </AlertDialogTrigger>
                                    <AlertDialogContent>
                                        <AlertDialogHeader>
                                            <AlertDialogTitle>Forget this phone?</AlertDialogTitle>
                                            <AlertDialogDescription>
                                                This removes the saved WhatsApp pairing from this location. To connect again, you will need to scan a new QR code from the phone.
                                            </AlertDialogDescription>
                                        </AlertDialogHeader>
                                        <AlertDialogFooter>
                                            <AlertDialogCancel>Keep phone</AlertDialogCancel>
                                            <AlertDialogAction onClick={() => runAction("forget", clearWhatsAppWebBridge, "Saved phone pairing removed")} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                                                Forget this phone
                                            </AlertDialogAction>
                                        </AlertDialogFooter>
                                    </AlertDialogContent>
                                </AlertDialog>
                            )}
                        </div>
                    </CardContent>
                </Card>
            </div>

            <Collapsible open={technicalOpen} onOpenChange={setTechnicalOpen}>
                <Card>
                    <CollapsibleTrigger asChild>
                        <Button type="button" variant="ghost" className="min-h-11 w-full justify-between rounded-b-none px-6" aria-expanded={technicalOpen}>
                            Technical details
                            <ChevronDown className={`h-4 w-4 transition-transform ${technicalOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                        </Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                        <CardContent className="grid gap-3 border-t pt-5 text-sm sm:grid-cols-2">
                            <div><span className="font-medium">Database status:</span> {diagnostics?.dbStatus || session?.status || "not created"}</div>
                            <div><span className="font-medium">Service reachable:</span> {diagnostics?.reachable ? "yes" : "no"}</div>
                            <div><span className="font-medium">Worker status:</span> {diagnostics?.workerStatus || "not registered"}</div>
                            <div><span className="font-medium">Worker ready:</span> {diagnostics?.workerReady ? "yes" : "no"}</div>
                            <div><span className="font-medium">Session count:</span> {diagnostics?.sessionCount ?? "unknown"}</div>
                            <div><span className="font-medium">Protocol timeout:</span> {diagnostics?.protocolTimeoutMs ? `${diagnostics.protocolTimeoutMs}ms` : "unknown"}</div>
                            {diagnostics?.message && <div className="sm:col-span-2"><span className="font-medium">Diagnostic:</span> {diagnostics.message}</div>}
                            {diagnostics?.baseUrl && <div className="break-all sm:col-span-2"><span className="font-medium">Service URL:</span> {diagnostics.baseUrl}</div>}
                            {diagnostics?.sessionDir && <div className="break-all sm:col-span-2"><span className="font-medium">Session directory:</span> {diagnostics.sessionDir}</div>}
                        </CardContent>
                    </CollapsibleContent>
                </Card>
            </Collapsible>
        </SettingsPage>
    );
}
