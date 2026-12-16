"use client";

import { useCrmVocabulary } from "./crm-realm";
import { useEffect, useState } from "react";
import {
    getCurrentUserAiUsageSummary,
    getLocationAiUsageSummary,
    type LocationAiUsageSummary,
} from "@/app/(main)/admin/_actions/ai-usage";
import { Sparkles, TrendingUp, Cpu, DollarSign } from "lucide-react";
import { FormButton } from "@/components/form/button";
import { SegmentedControl } from "@/components/form/controls";
import type { AiUsageViewScope } from "@/lib/ai/usage-summary-scope";

const FEATURE_LABELS: Record<string, string> = {
    conversational_ai: "Conversations",
    property_match_campaigns: "Property Campaigns",
    contact_verification: "Contact Verification",
    requirements_intelligence: "Requirements Intelligence",
    property_image_enhancement: "Image Enhancement",
    property_printing: "Property Printing",
    property_translation: "Property Translation",
    audio_transcription: "Audio Transcription",
    viewing_translation: "Live Assist · Translation",
    viewing_insights: "Live Assist · Insights",
    viewing_session: "Live Assist",
    viewing_session_assistant: "Live Assist · Ask AI",
    smart_reply: "Smart Reply",
    smart_agent: "Smart Agent",
    prospect_classification: "Prospect Classification",
};

const ACTION_LABELS: Record<string, string> = {
    generate_draft: "Generate conversation draft",
    generate_draft_error: "Conversation draft error",
    score_candidate: "Score campaign contact",
    verify_contact_profile: "Verify campaign contact",
    profile_scan: "Verify contact profile",
    generate_requirement_proposal: "Extract requirements",
    assess_no_change: "Assess requirements",
    generate_print_copy: "Generate property print copy",
    translate_property: "Translate property",
    analyze: "Analyze",
    generate: "Generate",
    precision_remove: "Precision remove",
    predict_room_type: "Predict room type",
    viewing_session_usage: "Live Assist session activity",
    viewing_session_audio_transcribe: "Live Assist · Transcribe audio",
    viewing_session_assistant_answer: "Live Assist · Ask AI answer",
};

const PROVIDER_LABELS: Record<string, string> = {
    google_gemini: "Gemini",
    vertex_imagen: "Imagen",
    openai: "OpenAI",
    chatgpt_subscription: "ChatGPT Subscription",
};

function formatCost(cost: number): string {
    if (cost === 0) return "$0.00";
    if (cost < 0.01) return `$${cost.toFixed(4)}`;
    return `$${cost.toFixed(2)}`;
}

function formatTokens(tokens: number): string {
    if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
    if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
    return String(tokens);
}

/** Unknown codes still read as words: "property_translation" becomes "Property translation". */
function plainCode(code: string): string {
    const text = code.replace(/[_-]+/g, " ").trim();
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : code;
}

const panel = { gap: "0.75rem", padding: "1.1rem 1.25rem", alignContent: "start" } as const;
const list = { listStyle: "none", margin: 0, padding: 0 } as const;
const rowStyle = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", padding: "0.55rem 0", borderTop: "1px solid color-mix(in srgb, var(--form-ink) 8%, transparent)" } as const;

function Breakdown({ title, children }: { title: string; children: React.ReactNode }) {
    return <div><h3 className="fm-eyebrow" style={{ marginBottom: "0.35rem" }}>{title}</h3><ul style={list}>{children}</ul></div>;
}

function Stat({ icon, value, label }: { icon: React.ReactNode; value: string; label: string }) {
    return <div className="fm-panel" style={{ gridAutoFlow: "column", gridTemplateColumns: "auto 1fr", alignItems: "center", gap: "0.75rem", background: "var(--form-surface)" }}>
        <span aria-hidden="true" style={{ color: "var(--form-muted)" }}>{icon}</span>
        <div><p style={{ font: "650 1.5rem/1.1 var(--form-font)", letterSpacing: "-0.02em" }}>{value}</p><p className="fm-meta">{label}</p></div>
    </div>;
}

export function GlobalAiUsageWidget({
    canViewLocationUsage,
}: {
    canViewLocationUsage: boolean;
}) {
    const vocabulary = useCrmVocabulary();
    const [data, setData] = useState<LocationAiUsageSummary | null>(null);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [scope, setScope] = useState<AiUsageViewScope>("user");

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setFailed(false);

        const request = scope === "location"
            ? getLocationAiUsageSummary()
            : getCurrentUserAiUsageSummary();

        request
            .then((summary) => {
                if (!cancelled) setData(summary);
            })
            .catch(() => {
                if (!cancelled) { setData(null); setFailed(true); }
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [scope, attempt]);

    const heading = scope === "location"
        ? `${vocabulary.tenantTitle} AI use this month`
        : "Your AI use this month";

    const scopeSwitch = canViewLocationUsage ? (
        <SegmentedControl
            label="AI usage view"
            value={scope}
            onChange={setScope}
            options={[{ value: "user", label: "My use" }, { value: "location", label: `${vocabulary.tenantTitle} use` }]}
        />
    ) : null;

    const head = (extra?: React.ReactNode) => (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.75rem" }}>
            <h2 className="fm-h3" style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}><Sparkles aria-hidden="true" style={{ width: "1.1rem", height: "1.1rem" }} />{heading}</h2>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.75rem" }}>{scopeSwitch}{extra}</div>
        </div>
    );

    if (loading) {
        return (
            <section className="fm-panel" style={panel} aria-busy="true">
                {head()}
                <div role="status" aria-live="polite">
                    <span className="fm-sr">Loading {scope === "location" ? vocabulary.tenant : "your"} AI use</span>
                    <div aria-hidden="true" style={{ display: "grid", gap: "0.75rem", gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))" }}>
                        {[0, 1, 2].map((i) => <div key={i} className="fm-panel" style={{ height: "4rem", opacity: 0.5, background: "var(--form-surface)" }} />)}
                    </div>
                </div>
            </section>
        );
    }

    if (failed) {
        return (
            <section className="fm-panel" style={panel}>
                {head()}
                <p role="alert" className="fm-note">AI use could not be loaded.</p>
                <div><FormButton variant="surface" onClick={() => setAttempt((n) => n + 1)}>Try again</FormButton></div>
            </section>
        );
    }

    if (!data || data.totalCalls === 0) {
        return (
            <section className="fm-panel" style={panel}>
                {head()}
                <p className="fm-meta">No AI use recorded yet this month.</p>
            </section>
        );
    }

    return (
        <section className="fm-panel" style={panel}>
            {head(<span className="fm-meta">{new Date().toLocaleString("default", { month: "long", year: "numeric" })}</span>)}

            {scope === "location" && (
                <p className="fm-meta">Includes use by all team members and the Location&apos;s automatic workflows.</p>
            )}

            <div style={{ display: "grid", gap: "0.75rem", gridTemplateColumns: "repeat(auto-fit, minmax(11rem, 1fr))" }}>
                <Stat icon={<TrendingUp style={{ width: "1.25rem", height: "1.25rem" }} />} value={data.totalCalls.toLocaleString()} label="AI calls" />
                <Stat icon={<Cpu style={{ width: "1.25rem", height: "1.25rem" }} />} value={formatTokens(data.totalTokens)} label="Tokens" />
                <Stat icon={<DollarSign style={{ width: "1.25rem", height: "1.25rem" }} />} value={formatCost(data.totalEstimatedCostUsd)} label="Estimated cost" />
            </div>

            <div style={{ display: "grid", gap: "1.25rem", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 18rem), 1fr))" }}>
                {data.byFeatureArea.length > 0 && (
                    <Breakdown title="By feature">
                        {data.byFeatureArea.map((f) => (
                            <li key={f.featureArea} style={rowStyle}>
                                <span style={{ fontWeight: 600 }}>{FEATURE_LABELS[f.featureArea] || plainCode(f.featureArea)}</span>
                                <span className="fm-meta" style={{ whiteSpace: "nowrap" }}>{f.count} calls · <strong style={{ color: "var(--form-ink)" }}>{formatCost(f.costUsd)}</strong></span>
                            </li>
                        ))}
                    </Breakdown>
                )}

                {data.byAction?.length > 0 && (
                    <Breakdown title="By kind of call">
                        {data.byAction.slice(0, 10).map((item) => (
                            <li key={`${item.featureArea}::${item.action}`} style={rowStyle}>
                                <div style={{ minWidth: 0 }}>
                                    <p style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{ACTION_LABELS[item.action] || plainCode(item.action)}</p>
                                    <p className="fm-meta">{FEATURE_LABELS[item.featureArea] || plainCode(item.featureArea)}</p>
                                </div>
                                <span className="fm-meta" style={{ whiteSpace: "nowrap" }}>{item.count} calls · <strong style={{ color: "var(--form-ink)" }}>{formatCost(item.costUsd)}</strong></span>
                            </li>
                        ))}
                    </Breakdown>
                )}

                {data.byModel.length > 0 && (
                    <Breakdown title="By model">
                        {data.byModel.map((m) => (
                            <li key={`${m.provider}::${m.model}`} style={rowStyle}>
                                <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                                    <span style={{ fontWeight: 600 }}>{m.model}</span>
                                    <span className="fm-meta"> ({PROVIDER_LABELS[m.provider] || plainCode(m.provider)})</span>
                                </div>
                                <span className="fm-meta" style={{ whiteSpace: "nowrap" }}>{m.count} calls · <strong style={{ color: "var(--form-ink)" }}>{formatCost(m.costUsd)}</strong></span>
                            </li>
                        ))}
                    </Breakdown>
                )}
            </div>
        </section>
    );
}
