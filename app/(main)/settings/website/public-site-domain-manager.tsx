"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Check, Copy, ExternalLink, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { FormButton } from "@/components/form/button";
import { FormDialog } from "@/components/form/overlays";

type ManagedDomain = {
    id: string;
    hostname: string;
    role: "CANONICAL" | "REDIRECT";
    status: "PENDING" | "VERIFIED" | "ACTIVE" | "RELEASED";
    verificationToken: string;
    provisioningError: string | null;
    verifiedAt: string | null;
    activatedAt: string | null;
};

const STATUS_TEXT: Record<ManagedDomain["status"], string> = {
    PENDING: "Waiting for DNS check",
    VERIFIED: "Verified, finishing setup",
    ACTIVE: "Live",
    RELEASED: "Released",
};

async function readPayload(response: Response) {
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Domain operation failed.");
    return payload;
}

export function PublicSiteDomainManager({
    locationId,
    initialDomains,
}: {
    locationId: string;
    initialDomains: ManagedDomain[];
}) {
    const router = useRouter();
    const [domains, setDomains] = useState(initialDomains);
    const [hostname, setHostname] = useState("");
    const [busyId, setBusyId] = useState<string | null>(null);
    const [copied, setCopied] = useState<string | null>(null);
    const [releasing, setReleasing] = useState<ManagedDomain | null>(null);
    const [releaseText, setReleaseText] = useState("");
    const [releaseError, setReleaseError] = useState<string | null>(null);
    const canonical = useMemo(() => domains.find((item) => item.role === "CANONICAL" && item.status === "ACTIVE"), [domains]);

    const copy = async (value: string, key: string) => {
        await navigator.clipboard.writeText(value);
        setCopied(key);
        setTimeout(() => setCopied(null), 1500);
    };

    const claim = async () => {
        if (!hostname.trim()) return;
        setBusyId("claim");
        try {
            const payload = await readPayload(await fetch("/api/admin/public-site-domains", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ locationId, hostname }),
            }));
            setDomains((current) => [...current.filter((item) => item.id !== payload.domain.id), payload.domain]);
            setHostname("");
            toast.success("Domain claimed. Add the TXT and routing records, then verify it.");
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not claim domain.");
        } finally {
            setBusyId(null);
        }
    };

    const refreshDomains = async () => {
        const response = await fetch(`/api/admin/public-site-domains?locationId=${encodeURIComponent(locationId)}`);
        if (response.ok) setDomains((await response.json()).domains || []);
    };

    const runAction = async (domain: ManagedDomain, action: "verify" | "retry") => {
        setBusyId(domain.id);
        try {
            const payload = await readPayload(await fetch(`/api/admin/public-site-domains/${domain.id}/${action}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ locationId }),
            }));
            if (payload.domains) setDomains(payload.domains);
            router.refresh();
            toast.success(action === "verify" ? "Verification completed." : "Provisioning completed.");
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Domain operation failed.");
            await refreshDomains();
        } finally {
            setBusyId(null);
        }
    };

    const release = async (domain: ManagedDomain) => {
        const confirmation = releaseText.trim();
        if (confirmation !== "RELEASE") return;
        setBusyId(domain.id);
        setReleaseError(null);
        try {
            const payload = await readPayload(await fetch(`/api/admin/public-site-domains/${domain.id}`, {
                method: "DELETE",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ locationId, confirmation }),
            }));
            setDomains(payload.domains || []);
            setReleasing(null);
            setReleaseText("");
            router.refresh();
            toast.success("Domain released.");
        } catch (error) {
            setReleaseError(error instanceof Error ? error.message : "Could not release the domain. Try again.");
        } finally {
            setBusyId(null);
        }
    };

    const copyButton = (value: string, key: string, label: string) => (
        <FormButton size="icon-sm" variant="ghost" title={`Copy ${label}`} onClick={() => copy(value, key)} icon={copied === key ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}>
            <span className="fm-sr">{copied === key ? "Copied" : `Copy ${label}`}</span>
        </FormButton>
    );

    return (
        <section className="fm-panel" style={{ gap: "1rem", padding: "1.1rem 1.25rem" }}>
            <div style={{ display: "grid", gap: "0.2rem" }}>
                <h2 className="fm-h3">Public domains</h2>
                <p className="fm-meta">Verify a new domain before you switch to it. Old domains keep redirecting to the main address until you release them.</p>
            </div>

            <form style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }} onSubmit={(event) => { event.preventDefault(); claim(); }}>
                <input className="fm-field" style={{ flex: "1 1 16rem", width: "auto" }} value={hostname} onChange={(event) => setHostname(event.target.value)}
                    placeholder="properties.example.com" aria-label="New public hostname" />
                <FormButton type="submit" variant="primary" loading={busyId === "claim"} disabled={busyId !== null || !hostname.trim()}>Add domain</FormButton>
            </form>

            {domains.length === 0 ? (
                <p className="fm-meta">No domain yet. Add a hostname and verify it to publish your website.</p>
            ) : !canonical ? (
                <p className="fm-note" role="status">No domain is live yet. Finish verifying one below to publish your website.</p>
            ) : null}

            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "0.6rem" }}>
                {domains.map((domain) => {
                    const pending = domain.status === "PENDING";
                    const working = busyId === domain.id;
                    const txtName = `_estio-verification.${domain.hostname}`;
                    return (
                        <li key={domain.id} className="fm-panel" style={{ background: "var(--form-surface)" }}>
                            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.6rem" }}>
                                <div style={{ minWidth: 0 }}>
                                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.4rem" }}>
                                        <strong style={{ overflowWrap: "anywhere" }}>{domain.hostname}</strong>
                                        <span className="fm-tag">{domain.role === "CANONICAL" ? "Main address" : "Redirects to main"}</span>
                                        <span className={domain.status === "ACTIVE" ? "fm-tag fm-tag--ok" : "fm-tag"}>{STATUS_TEXT[domain.status]}</span>
                                    </div>
                                    {domain.role === "REDIRECT" && canonical ? <p className="fm-meta">Sends visitors to {canonical.hostname}, keeping the path and query.</p> : null}
                                </div>
                                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.25rem" }}>
                                    {domain.status === "ACTIVE" ? <a className="fm-btn fm-btn--ghost fm-btn--icon fm-btn--sm" href={`https://${domain.hostname}`} target="_blank" rel="noreferrer" title="Open domain"><ExternalLink aria-hidden="true" /><span className="fm-sr">Open {domain.hostname} (opens in a new tab)</span></a> : null}
                                    {pending ? <FormButton size="sm" variant="primary" onClick={() => runAction(domain, "verify")} loading={working}>Check DNS now</FormButton> : null}
                                    {domain.provisioningError && domain.status === "VERIFIED" ? <FormButton size="sm" variant="surface" onClick={() => runAction(domain, "retry")} loading={working}>Retry setup</FormButton> : null}
                                    <FormButton size="icon-sm" variant="ghost" title={`Release ${domain.hostname}`} disabled={working}
                                        onClick={() => { setReleaseText(""); setReleaseError(null); setReleasing(domain); }} icon={<Trash2 aria-hidden="true" />}><span className="fm-sr">Release {domain.hostname}</span></FormButton>
                                </div>
                            </div>
                            {pending ? (
                                <dl className="fm-kv-grid" style={{ gridTemplateColumns: "1fr" }}>
                                    <div className="fm-kv"><dt>1. Add this TXT record at your DNS provider</dt>
                                        <dd style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.25rem" }}><span className="fm-meta">Name</span> <code style={{ overflowWrap: "anywhere" }}>{txtName}</code>{copyButton(txtName, `${domain.id}:name`, "record name")}</dd>
                                        <dd style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.25rem" }}><span className="fm-meta">Value</span> <code style={{ overflowWrap: "anywhere" }}>{domain.verificationToken}</code>{copyButton(domain.verificationToken, `${domain.id}:token`, "record value")}</dd></div>
                                    <div className="fm-kv"><dt>2. Point the domain to Estio</dt><dd>Point the A or AAAA records to Estio, or set a CNAME at your DNS provider. Then choose Check DNS now.</dd></div>
                                </dl>
                            ) : null}
                            {domain.provisioningError ? <p role="alert" className="fm-note">{domain.provisioningError}</p> : null}
                        </li>
                    );
                })}
            </ul>

            <FormDialog open={releasing !== null} onOpenChange={(next) => { if (!next && busyId === null) setReleasing(null); }}
                title={releasing ? `Release ${releasing.hostname}?` : "Release domain?"}
                description={releasing ? `Estio will stop serving ${releasing.hostname}. Existing links to it will break.${releasing.role === "CANONICAL" && releasing.status === "ACTIVE" ? " This Location will have no public domain." : ""}` : undefined}
                actions={<>
                    <FormButton variant="surface" onClick={() => setReleasing(null)} disabled={busyId !== null}>Keep domain</FormButton>
                    <FormButton variant="danger" disabled={releaseText.trim() !== "RELEASE"} loading={releasing !== null && busyId === releasing.id} onClick={() => releasing && release(releasing)}>Release domain</FormButton>
                </>}>
                <label className="fm-label"><span>Type RELEASE to confirm</span>
                    <input className="fm-field" value={releaseText} onChange={(event) => setReleaseText(event.target.value)} autoComplete="off" placeholder="RELEASE" />
                </label>
                {releaseError ? <p role="alert" className="fm-note">{releaseError}</p> : null}
            </FormDialog>
        </section>
    );
}
