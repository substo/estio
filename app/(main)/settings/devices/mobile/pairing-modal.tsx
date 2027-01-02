"use client";

import { useEffect, useState, useTransition } from "react";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import QRCode from "qrcode";
import type { PairingMode } from "@/lib/sms-relay/device-capabilities";
import type { PilotConsent } from "@/app/api/sms-relay/devices/initiate-pairing/issue";
import { getSmsRelayDevices, initiatePairing, updateDevice, type SmsRelayDevice } from "./actions";

export function PairingModal({
    substo,
    restoreFocus,
    pilot,
    enabled,
    devices,
    onClose,
    onPaired,
}: {
    substo: boolean;
    restoreFocus: () => void;
    pilot: PilotConsent | null;
    enabled: boolean;
    devices: SmsRelayDevice[];
    onClose: () => void;
    onPaired: () => void;
}) {
    const [mode, setMode] = useState<PairingMode>(substo ? "interactive_sms" : "sms_relay");
    const [iphoneEgress, setIphoneEgress] = useState(false);
    const isIPhone = mode !== "sms_relay";
    const isPilot = mode === "ios_carrier_sms";
    const conflict = devices.some(device => device.paired && (isPilot || device.capabilities.includes("ios_carrier_sms")));
    const blocked = conflict ? "Unlink the paired phone before switching to or from the carrier pilot."
        : isPilot && !pilot ? "The carrier pilot is unavailable."
        : isPilot && !enabled ? "Turn on SMS under Mobile first." : null;
    const [label, setLabel] = useState(substo ? "iPhone" : "Android Device");
    const [step, setStep] = useState<"form" | "scanning" | "phone">("form");
    const [phoneNumber, setPhoneNumber] = useState("");
    const [pairData, setPairData] = useState<{
        pairCode: string;
        qrPayload: string;
        deviceId: string;
        expiresInSeconds: number;
    } | null>(null);
    const [qrDataUrl, setQrDataUrl] = useState<string>("");
    const [countdown, setCountdown] = useState(600);
    const [isPending, startTransition] = useTransition();
    const [error, setError] = useState<string | null>(null);

    const handleInitiate = () => {
        setError(null);
        startTransition(async () => {
            try {
                const result = await initiatePairing(label, mode, isPilot && pilot ? pilot : undefined, isIPhone && iphoneEgress);
                if (!result.data) {
                    setError(result.error);
                    return;
                }
                const data = result.data;
                setPairData(data);
                setCountdown(data.expiresInSeconds);
                setStep("scanning");
                if (isIPhone) return;
                // Generate QR code
                const url = await QRCode.toDataURL(data.qrPayload, {
                    width: 240,
                    margin: 2,
                    // The QR library needs hex colours. A scanner needs dark on light in both themes.
                    color: { dark: "#101114", light: "#ffffff" },
                });
                setQrDataUrl(url);
            } catch (err: any) {
                setError(err?.message || "Failed to initiate pairing");
            }
        });
    };

    // Countdown timer
    useEffect(() => {
        if (step !== "scanning") return;
        const timer = setInterval(() => {
            setCountdown((c) => {
                if (c <= 1) { clearInterval(timer); return 0; }
                return c - 1;
            });
        }, 1000);
        return () => clearInterval(timer);
    }, [step]);

    // Poll for pairing completion
    useEffect(() => {
        if (step !== "scanning" || !pairData) return;
        let active = true;
        const timer = setInterval(async () => {
            const devices = await getSmsRelayDevices().catch(() => null);
            if (!active) return;
            if (!devices) {
                setError("Could not check the pairing. Retrying…");
                return;
            }
            setError(null);
            const matched = devices.find((d) => d.id === pairData.deviceId && d.paired);
            if (matched) {
                clearInterval(timer);
                if (matched.phoneNumber) {
                    onPaired();
                } else {
                    setError(null);
                    setStep("phone");
                }
            }
        }, 3000);
        return () => { active = false; clearInterval(timer); };
    }, [step, pairData, onPaired]);

    const mins = String(Math.floor(countdown / 60)).padStart(2, "0");
    const secs = String(countdown % 60).padStart(2, "0");

    const handlePhoneNumberSave = () => {
        if (!pairData || !phoneNumber.trim()) return;
        setError(null);
        startTransition(async () => {
            try {
                await updateDevice(pairData.deviceId, { phoneNumber });
                onPaired();
            } catch (err: any) {
                setError(err?.message || "Failed to save the mobile number");
            }
        });
    };

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent
                onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}
                className="max-h-[calc(100dvh-1.5rem)] w-[calc(100vw-1.5rem)] max-w-[640px] gap-0 overflow-x-hidden overflow-y-auto rounded-2xl p-0 sm:w-full">
                <DialogHeader className="border-b border-form-line px-5 pb-4 pr-14 pt-5 text-left sm:px-7 sm:pt-6">
                    <DialogTitle className="text-xl font-bold text-form-ink">Pair mobile device</DialogTitle>
                    <DialogDescription className="text-sm text-form-muted">
                        {isPilot ? "Use a dedicated iPhone. Keep the app open to send SMS and receive replies."
                            : isIPhone ? "Approve each message on your iPhone." : "Android can relay SMS and STO traffic automatically."}
                    </DialogDescription>
                </DialogHeader>

                {step === "form" && (
                    <form
                        className="px-5 py-5 sm:px-7 sm:pb-7"
                        onSubmit={(event) => {
                            event.preventDefault();
                            if (!isPending && !blocked && label.trim()) handleInitiate();
                        }}
                    >
                        <div style={styles.field}>
                            <label htmlFor="pairing-mode" style={styles.label}>Phone type</label>
                            <select
                                id="pairing-mode"
                                style={styles.input}
                                value={mode}
                                disabled={isPending}
                                onChange={(event) => {
                                    const next = event.target.value as PairingMode;
                                    setMode(next);
                                    setIphoneEgress(false);
                                    setError(null);
                                    setLabel(next === "sms_relay" ? "Android Device" : "iPhone");
                                }}
                            >
                                {!substo && <option value="sms_relay">Android (automatic relay)</option>}
                                <option value="interactive_sms">iPhone (user-approved SMS)</option>
                                {!substo && (pilot || isPilot) && <option value="ios_carrier_sms">iPhone (carrier SMS pilot)</option>}
                            </select>
                        </div>
                        {isPilot && pilot && !blocked && (
                            <label key={pilot.line + pilot.peer} className="mb-4 flex items-start gap-2 text-sm text-form-ink">
                                <input type="checkbox" required disabled={isPending} className="mt-1" />
                                <span>
                                    I authorize automatic SMS from <strong>{pilot.line}</strong> to <strong>{pilot.peer}</strong> only.
                                    Estio will save replies from this number. Carrier charges may apply.
                                </span>
                            </label>
                        )}
                        {isIPhone && !blocked && (
                            <label className="mb-4 flex items-start gap-2 text-sm text-form-ink">
                                <input type="checkbox" className="mt-1" checked={iphoneEgress} disabled={isPending}
                                    onChange={event => setIphoneEgress(event.target.checked)} />
                                <span>
                                    Allow WhatsApp Web traffic through this iPhone for this pairing.
                                    <span className="mt-1 block text-xs text-form-muted">
                                        Keep the app open in the foreground. Mobile data charges may apply.
                                        Select the phone under STO Secure Delivery after pairing.
                                    </span>
                                </span>
                            </label>
                        )}
                        <div style={styles.field}>
                            <label htmlFor="pairing-label" style={styles.label}>Device label</label>
                            <input
                                id="pairing-label"
                                style={styles.input}
                                value={label}
                                disabled={isPending}
                                onChange={(e) => setLabel(e.target.value)}
                                placeholder={isIPhone ? "e.g. Limassol Office iPhone" : "e.g. Limassol Office Android"}
                                autoFocus
                            />
                            <p style={styles.hint}>
                                Choose a name to identify this phone.
                            </p>
                        </div>
                        {(blocked || error) && <p role="alert" style={styles.errorText}>{blocked || error}</p>}
                        <button
                            type="submit"
                            style={isPending ? styles.btnPrimary.loading : styles.btnPrimary.default}
                            disabled={isPending || !!blocked || !label.trim()}
                        >
                            {isPending ? "Generating…" : isIPhone ? "Generate pairing code" : "Generate QR Code →"}
                        </button>
                    </form>
                )}

                {step === "scanning" && pairData && (
                    <div className="px-5 py-5 sm:px-7 sm:pb-7">
                        <div className={isIPhone ? "mb-5" : "mb-5 grid min-w-0 items-center justify-items-center gap-5 md:grid-cols-[180px_minmax(0,1fr)] md:justify-items-stretch"}>
                            {isIPhone ? null : qrDataUrl ? (
                                <img
                                    src={qrDataUrl}
                                    alt="Scan this QR code with the Estio SIM Relay app"
                                    className="block h-44 w-44 max-w-full rounded-xl border border-form-line sm:h-[180px] sm:w-[180px]"
                                />
                            ) : (
                                <div className="flex h-44 w-44 max-w-full items-center justify-center rounded-xl bg-form-soft text-sm text-form-muted sm:h-[180px] sm:w-[180px]">
                                    Generating QR…
                                </div>
                            )}
                            <div className="min-w-0 w-full text-center">
                                <p className="mb-2.5 text-xs text-form-muted">{isIPhone ? "Pairing code" : "or enter code manually"}</p>
                                <div
                                    className="mx-auto grid w-full max-w-[246px] grid-cols-6 gap-1.5"
                                    aria-label={`Pairing code ${pairData.pairCode.split("").join(" ")}`}
                                >
                                    {pairData.pairCode.split("").map((ch, i) => (
                                        <span
                                            key={i}
                                            aria-hidden="true"
                                            className="flex h-10 min-w-0 items-center justify-center rounded-lg border border-form-line bg-form-soft font-mono text-lg font-bold text-form-ink sm:h-[42px] sm:text-xl"
                                        >
                                            {ch}
                                        </span>
                                    ))}
                                </div>
                                <p className={`mt-2.5 text-xs ${countdown > 0 ? "text-form-muted" : "font-medium text-form-notice"}`} aria-live="polite">
                                    {countdown > 0
                                        ? `Expires in ${mins}:${secs}`
                                        : "⚠️ Code expired — close and try again"}
                                </p>
                            </div>
                        </div>
                        {error && <p role="alert" style={styles.errorText}>{error}</p>}
                        <div style={styles.stepsList}>
                            <p style={styles.stepsTitle}>Steps on the {isIPhone ? "iPhone" : "Android device"}:</p>
                            <ol style={styles.olList}>
                                {isIPhone ? (
                                    <>
                                        <li>Open {substo ? "Substo" : "Estio"} on the iPhone.</li>
                                        <li>{isPilot ? "Choose Carrier pilot and enter the code above." : "Enter the code above. Review each SMS in Messages."}</li>
                                        <li>{iphoneEgress ? "Turn on WhatsApp Web for this pairing." : "Leave WhatsApp Web off for this SMS-only code."}</li>
                                        {isPilot && <li>Check the dedicated line.</li>}
                                        <li>{isPilot || iphoneEgress ? "Keep the app open in the foreground." : "Open the app when messages need approval."}</li>
                                        {iphoneEgress && <li>Select this iPhone under STO Secure Delivery after pairing.</li>}
                                    </>
                                ) : (
                                    <>
                                        <li>Install the SIM Relay app (APK).</li>
                                        <li>Open the app and choose <strong>Pair with Estio</strong>.</li>
                                        <li>Scan the QR code or type the code above.</li>
                                        <li>Grant the requested SMS and phone-number permissions.</li>
                                    </>
                                )}
                            </ol>
                        </div>
                        <div className="flex items-center justify-center gap-2.5 text-center">
                            <div className="fm-spinner" />
                            <span className="fm-meta">Waiting for device to complete pairing…</span>
                        </div>
                    </div>
                )}

                {step === "phone" && pairData && (
                    <form
                        className="px-5 py-5 sm:px-7 sm:pb-7"
                        onSubmit={(event) => {
                            event.preventDefault();
                            if (!isPending && phoneNumber.trim()) handlePhoneNumberSave();
                        }}
                    >
                        <div className="mb-5 rounded-xl border border-form-line bg-form-notice-bg p-4">
                            <p className="m-0 text-sm font-semibold text-form-notice">Phone connected — one detail is missing</p>
                            <p className="mb-0 mt-1.5 text-sm leading-5 text-form-notice">
                                {isIPhone
                                    ? "Apple does not expose the SIM phone number to this app, so enter it manually."
                                    : "Android could not read the number from the SIM. Some carriers do not store it on the SIM, even when phone permissions are granted."}
                            </p>
                        </div>
                        <div style={styles.field}>
                            <label htmlFor="paired-device-phone-number" style={styles.label}>Mobile phone number</label>
                            <input
                                id="paired-device-phone-number"
                                type="tel"
                                inputMode="tel"
                                autoComplete="tel"
                                style={styles.input}
                                value={phoneNumber}
                                onChange={(event) => setPhoneNumber(event.target.value)}
                                placeholder="e.g. +35799123456"
                                aria-describedby="paired-device-phone-help"
                                autoFocus
                            />
                            <p id="paired-device-phone-help" style={styles.hint}>
                                Use international format. The app needs this to identify the SIM line and route SMS
                                conversations to the correct phone. It does not change your WhatsApp account number.
                            </p>
                        </div>
                        {error && <p role="alert" style={styles.errorText}>{error}</p>}
                        <button
                            type="submit"
                            style={isPending ? styles.btnPrimary.loading : styles.btnPrimary.default}
                            disabled={isPending || !phoneNumber.trim()}
                        >
                            {isPending ? "Saving…" : "Save number and finish"}
                        </button>
                    </form>
                )}
            </DialogContent>
        </Dialog>
    );
}

const styles = {
    btnPrimary: {
        default: {
            background: "var(--form-ink)",
            color: "var(--form-surface)",
            border: "none",
            borderRadius: 8,
            padding: "10px 20px",
            fontSize: 14,
            fontWeight: 600,
            cursor: "pointer",
            whiteSpace: "nowrap",
        } as React.CSSProperties,
        loading: {
            background: "var(--form-line)",
            color: "var(--form-muted)",
            border: "none",
            borderRadius: 8,
            padding: "10px 20px",
            fontSize: 14,
            fontWeight: 600,
            cursor: "not-allowed",
            whiteSpace: "nowrap",
        } as React.CSSProperties,
    },
    field: { marginBottom: 16 },
    label: { display: "block", fontSize: 13, fontWeight: 600, color: "var(--form-ink)", marginBottom: 6 },
    input: {
        width: "100%", boxSizing: "border-box" as const,
        border: "1px solid var(--form-line)", borderRadius: 8,
        padding: "10px 14px", fontSize: 14, color: "var(--form-ink)",
        background: "var(--form-soft)",
    },
    hint: { fontSize: 12, color: "var(--form-muted)", marginTop: 4 },
    errorText: { fontSize: 13, color: "var(--form-danger)", marginBottom: 12 },

    stepsList: {
        background: "var(--form-soft)", borderRadius: 10,
        padding: "14px 18px", marginBottom: 20,
    },
    stepsTitle: { fontSize: 13, fontWeight: 600, color: "var(--form-ink)", margin: "0 0 8px" },
    olList: { margin: 0, paddingLeft: 20, fontSize: 13, color: "var(--form-muted)", lineHeight: 1.8 },
};
