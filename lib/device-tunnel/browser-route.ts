type BrowserSession = {
    id: string;
    sessionId: string;
    egressMode: string;
    tunnelBinding: { id: string; desiredState: string; status: string } | null;
};

// A failed query, mismatched session or missing device must never be treated
// as permission to launch the browser on the server's own connection.
export function checkedBrowserRoute(
    session: BrowserSession | null, sessionId: string, requiresDevice: boolean,
) {
    if (session?.sessionId === sessionId) {
        if (session.egressMode === "server" && !requiresDevice && !session.tunnelBinding) return null;
        const binding = session.tunnelBinding;
        if (session.egressMode === "device_tunnel" && binding?.desiredState === "active"
            && binding.status !== "revoked" && binding.id) {
            return { id: session.id, bindingId: binding.id };
        }
    }
    throw Object.assign(new Error("Cannot verify the assigned WhatsApp route."), { code: "DEVICE_EGRESS_OFFLINE" });
}
