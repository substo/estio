"use client";

import { useState } from "react";
import { FormButton } from "@/components/form/button";

export type RouteOrder = {
    id: string; epoch: number; policy: string | null; automatic: boolean; available: boolean;
    computers: { id: string; name: string; supported: boolean }[];
    computer: string | null; route: "computer" | "mobile" | "server" | null; mobileOnline: boolean;
};

export function RouteOrderSettings({ order, deviceId, reload }: {
    order: RouteOrder; deviceId: string; reload: () => void;
}) {
    const [computer, select] = useState(order.automatic ? order.computer ?? "" : order.computers[0]?.id ?? "");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const selected = order.computers.find(item => item.id === computer);
    async function save(automatic: boolean) {
        setPending(true);
        setError("");
        try {
            const response = await fetch("/api/admin/whatsapp-egress/bind", {
                method: "PUT", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ bindingId: order.id, deviceId, epoch: order.epoch, policy: order.policy,
                    computer: automatic && computer || null, automatic, allowServer: automatic }),
            });
            if (!response.ok) setError("Could not save this route. Check the current assignment and try again.");
        } catch { setError("Could not confirm the change. Check the current route before trying again."); }
        finally { reload(); setPending(false); }
    }
    const route = order.route === "server" ? "Server fallback" : order.route === "mobile" ? "Mobile"
        : order.route === "computer" ? "Computer" : "Waiting for a route";
    return <div className="space-y-2 py-3">
        <p className="font-medium" role="status">{order.automatic ? route : "Mobile only"}</p>
        {order.automatic && <p className="fm-meta">{order.computer ? "Computer → Mobile → Server" : "Mobile → Server"}</p>}
        {order.available ? <>
            <label className="block">Preferred computer
                <select className="block w-full max-w-sm rounded-lg border bg-transparent p-2" value={computer}
                    disabled={pending} onChange={event => select(event.target.value)}>
                    {computer && !selected && <option value={computer} disabled>Computer unavailable</option>}
                    {order.computers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                    <option value="">Start with mobile</option>
                </select>
            </label>
            {selected && !selected.supported && <p className="fm-meta">Update and restart the Mac companion to use this computer.</p>}
            <p className="fm-meta">{computer ? "Try the computer first, then the phone." : "Try the phone first."} If no device is available, WhatsApp will see the server IP. Changing this setting can interrupt a login.</p>
            {(!order.automatic || computer !== (order.computer ?? "")) &&
                <FormButton type="button" disabled={pending || Boolean(computer && !selected)} onClick={() => void save(true)}>Allow server fallback and save</FormButton>}
        </> : <p className="fm-meta">Automatic fallback needs an authorized gateway.</p>}
        {order.automatic && <FormButton type="button" variant="secondary" disabled={pending} onClick={() => void save(false)}>Use mobile only</FormButton>}
        {error && <p role="alert">{error}</p>}
    </div>;
}
