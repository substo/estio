type HeaderDevice = {
    paired: boolean;
    status: string;
};

export type DeviceHeaderStatus = {
    label: "CHECKING" | "LIVE" | "OFFLINE" | "NO DEVICES";
    background: string;
    borderColor: string;
    color: string;
    dotColor: string;
    pulse: boolean;
};

export function getDeviceHeaderStatus(
    devices: readonly HeaderDevice[],
    loading: boolean,
): DeviceHeaderStatus {
    if (loading) {
        return {
            label: "CHECKING",
            background: "var(--form-soft)",
            borderColor: "var(--form-line)",
            color: "var(--form-accent)",
            dotColor: "var(--form-accent)",
            pulse: false,
        };
    }

    if (devices.some((device) => device.paired && device.status.toLowerCase() === "online")) {
        return {
            label: "LIVE",
            background: "var(--form-added-bg)",
            borderColor: "var(--form-line)",
            color: "var(--form-added-text)",
            dotColor: "var(--form-added-text)",
            pulse: true,
        };
    }

    if (devices.some((device) => device.paired)) {
        return {
            label: "OFFLINE",
            background: "var(--form-notice-bg)",
            borderColor: "var(--form-line)",
            color: "var(--form-notice)",
            dotColor: "var(--form-notice)",
            pulse: false,
        };
    }

    return {
        label: "NO DEVICES",
        background: "var(--form-soft)",
        borderColor: "var(--form-line)",
        color: "var(--form-muted)",
        dotColor: "var(--form-muted)",
        pulse: false,
    };
}
