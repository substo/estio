"use client";

import { ArrowUpRight, Check, Sparkles } from "lucide-react";
import { StudioSettings, useSettingsHref } from "../_components/settings-breadcrumb";
import { useContext, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FormButton } from "@/components/form/button";
import { chooseReplySkill, replySkills, type ReplyRealm, type ReplyRules } from "@/lib/conversations/reply-rules";
import { ReplyDevice } from "./reply-device";
import { suggestReplyStyle } from "./actions";

export type SetupProfile = { name: string; summary: string; audience: string; tone: string; style: string; version: number };
export type Readiness = { state: "ready" | "verify" | "unavailable"; label: string; reason: string };
type Role = NonNullable<ReplyRules["setup"]>["role"];
type Suggestion = Extract<Awaited<ReturnType<typeof suggestReplyStyle>>, { success: true }>;

const roles = {
    estio: [
        { role: "product", label: "Agencies using our software", jobs: ["product_help"] },
        { role: "agency", label: "Property clients", jobs: ["viewing_management", "property_search"] },
        { role: "mixed", label: "Both", jobs: ["product_help", "viewing_management"] },
        { role: "other", label: "Other", jobs: [] },
    ],
    substo: [
        { role: "creator", label: "Creator partnerships", jobs: ["partnership", "quote"] },
        { role: "business", label: "Business clients", jobs: ["enquiry", "quote"] },
        { role: "product", label: "Software users", jobs: ["product_help", "support"] },
        { role: "mixed", label: "Several audiences", jobs: ["partnership", "enquiry"] },
        { role: "other", label: "Other", jobs: [] },
    ],
} satisfies Record<ReplyRealm, { role: Role; label: string; jobs: string[] }[]>;

export function audienceLabel(realm: ReplyRealm, setup: ReplyRules["setup"]) {
    return roles[realm].find(item => item.role === setup?.role)?.label ?? "Unspecified";
}

export const generalSample = { id: "general", sample: "Do you have information in Greek?" };

export function suggestedJobs(realm: ReplyRealm, rules: ReplyRules, blockedSkills: string[]) {
    const role = roles[realm].find(item => item.role === rules.setup?.role);
    const skills = replySkills(realm);
    return (role?.jobs ?? []).flatMap(job => {
        const skill = skills.find(item => item.id === job);
        return skill && !blockedSkills.includes(job) && chooseReplySkill(realm, rules, skill.sample)?.id === job ? [skill] : [];
    });
}

const tones = [
    { name: "Friendly", style: "Write in a warm, conversational voice. Acknowledge the request and ask one helpful question. Use everyday words." },
    { name: "Professional", style: "Use a courteous, professional tone. Give a clear answer first. Ask for the next detail without assuming agreement." },
    { name: "Brief", style: "Keep replies short and direct. Skip the introduction. Ask only for the most important missing detail." },
];

const choice = "inline-flex min-h-10 items-center gap-1 rounded-xl border border-form-line px-3 py-2 text-left text-sm font-medium hover:bg-form-soft aria-pressed:bg-form-ink aria-pressed:text-form-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--form-focus)]";
const link = "inline-flex items-center gap-1 text-sm font-medium underline underline-offset-4";

export function routeLabel(route?: Readiness) {
    if (!route || route.state === "verify") return "Needs verification";
    return route.label;
}

export function generationRoute(result: { model: string; provider?: string; fundingScope?: string | null }) {
    return [result.provider, result.model, result.fundingScope?.replaceAll("_", " ")].filter(Boolean).join(" · ");
}

export function canAttempt(route?: Readiness) {
    return route?.state === "ready" || route?.state === "verify";
}

export function ReplySetup({ accountId, version, dirty, realm, locationId, rules, savedStyle, profile, readiness, inboxReadiness, blockedSkills,
    onChange, onSelect, onAdjust, busy, onBusy }: {
    accountId?: string; version: number; dirty: boolean;
    realm: ReplyRealm; locationId: string; rules: ReplyRules; savedStyle: string; profile?: SetupProfile;
    readiness?: Readiness; inboxReadiness?: Readiness; blockedSkills: string[];
    onChange: (changes: Partial<ReplyRules>) => void; onSelect: (id: string) => void; onAdjust: () => void;
    busy: boolean; onBusy: (busy: boolean) => void;
}) {
    const id = useId();
    const changeButton = useRef<HTMLButtonElement>(null);
    const audience = useRef<HTMLDivElement>(null);
    const [changing, setChanging] = useState(!rules.setup);
    const [suggestion, setSuggestion] = useState<Suggestion>();
    const [error, setError] = useState("");
    const [previous, setPrevious] = useState<string>();
    const { setup, style } = rules;
    const proposed = suggestion?.style === style ? suggestion : undefined;
    const settingsHref = useSettingsHref();
    const profileHref = useContext(StudioSettings) ? "/studio/onboarding?update=1" : "/admin/onboarding?update=1";
    const role = roles[realm].find(item => item.role === setup?.role);
    const profileVersion = profile?.version ?? 0;
    const profileStyle = [profile?.tone, profile?.style].filter(Boolean).join("\n").slice(0, 2000);
    const profileChanged = setup && profileVersion !== setup.profileVersion;
    const canGenerate = canAttempt(readiness);
    const jobs = suggestedJobs(realm, rules, blockedSkills);
    function choose(next: string) {
        setError("");
        if (style !== next) {
            setPrevious(style);
            onChange({ style: next });
        }
    }
    function selectRole(next: Role) {
        const nextSetup = { role: next, profileVersion };
        setChanging(true);
        setSuggestion(undefined);
        setError("");
        onChange({ setup: nextSetup });
        const suggested = suggestedJobs(realm, { ...rules, setup: nextSetup }, blockedSkills);
        onSelect(suggested[0]?.id ?? generalSample.id);
    }
    async function prepare() {
        if (busy || !canGenerate) return;
        setError("");
        onBusy(true);
        try {
            const result = await suggestReplyStyle(locationId, setup);
            if (!result.success) { setError(result.error); return; }
            setSuggestion(result);
            choose(result.style);
        } catch {
            setError("We lost the connection. Your settings are unchanged. Check AI usage before trying again.");
        } finally {
            onBusy(false);
        }
    }

    return <div className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1 basis-44">
                <h2 className="text-lg font-semibold tracking-tight text-form-ink">{profile?.name || "Team replies"}</h2>
                {profile?.summary && <p className="line-clamp-2 text-sm text-form-body">{profile.summary}</p>}
                <p className="fm-meta line-clamp-2">{profile?.summary || profile?.audience || profile?.name
                    ? ["Business profile", profile.audience].filter(Boolean).join(" · ") : "No business details yet. You can still set up replies."}</p>
            </div>
            <a className={link} href={profileHref} target="_blank" rel="noopener noreferrer">
                Review business profile <ArrowUpRight className="size-3.5" /><span className="sr-only"> (new tab)</span>
            </a>
        </div>

        {profileChanged && <p className="fm-meta">The business profile changed. Choose the audience again to use the current profile.</p>}
        {changing || !role || profileChanged ? <div ref={audience} role="group" aria-labelledby={id} className="space-y-2">
            <h3 className="fm-h4" id={id}>Who are you replying to?</h3>
            <div className="flex flex-wrap gap-2">
                {roles[realm].map(item => <button key={item.role} type="button" className={choice}
                    aria-pressed={role === item} onClick={() => selectRole(item.role)}>
                    {role === item && <Check className="size-4 shrink-0" />}{item.label}
                </button>)}
            </div>
        </div> : <div className="flex flex-wrap items-center gap-3">
            <h3 className="fm-h4">{role.label}</h3>
            <button ref={changeButton} type="button" className={link} onClick={() => {
                flushSync(() => setChanging(true));
                audience.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
            }}>Change</button>
        </div>}

        {role && changing && rules.enabled && <div className="space-y-3 rounded-xl bg-form-soft p-3">
            {jobs.length ? <div className="grid gap-3 sm:grid-cols-2">
                {jobs.map(job => <div key={job.id}>
                    <h4 className="fm-h4">{job.title}</h4>
                    <p className="text-sm text-form-body">“{job.sample}”</p>
                </div>)}
            </div> : <div>
                <h4 className="fm-h4">General enquiries</h4>
                <p className="text-sm text-form-body">“{generalSample.sample}”</p>
            </div>}
            <div className="space-y-2">
                <p className="fm-meta">{style ? "Keep your writing style." : profileStyle ? "Use the tone and writing style from your profile." : "Start with a friendly tone."} Disabled skills stay off.</p>
                <div className="flex flex-wrap gap-2">
                    <FormButton variant="primary" onClick={() => {
                        if (!style) choose(profileStyle || tones[0].style);
                        onSelect(jobs[0]?.id ?? generalSample.id);
                        flushSync(() => setChanging(false));
                        changeButton.current?.focus();
                    }}>Use these</FormButton>
                    <FormButton variant="surface" onClick={onAdjust}>Adjust</FormButton>
                </div>
            </div>
        </div>}

        <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="fm-h4 mr-1">Tone</h3>
                {tones.map(value => <button key={value.name} type="button" className={choice}
                    aria-pressed={value.style === style} onClick={() => choose(value.style)}>{value.name}</button>)}
            </div>
            {style && <p className="max-h-40 overflow-auto whitespace-pre-wrap text-sm text-form-body">
                <strong className="block font-medium">{style === savedStyle ? "Current style" : "Proposed style"}</strong>{style}
            </p>}
            {style !== savedStyle && previous !== undefined && <button type="button" className={link}
                onClick={() => { onChange({ style: previous }); setPrevious(undefined); }}>Undo style change</button>}
            {proposed && <div className="space-y-1 rounded-xl bg-form-soft p-3 text-sm">
                <h4 className="fm-h4">AI example · {generationRoute(proposed)}</h4>
                <p>“{proposed.sample}”</p><p>{proposed.example}</p>
                <p className="fm-meta">{proposed.usedProfile ? "Based on your business profile" : "Uses a general style"}</p>
            </div>}
        </div>

        <div className="space-y-2 border-t border-form-line pt-3">
            <ReplyDevice realm={realm} locationId={locationId} accountId={accountId} version={version}
                profileVersion={profileVersion} dirty={dirty} busy={busy} onApply={choose} />
            <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
                <p className="fm-meta">Standard AI setup · <strong>{routeLabel(readiness)}</strong></p>
                <p className="fm-meta">Inbox drafts · <strong>{routeLabel(inboxReadiness)}</strong></p>
            </div>
            <p className="fm-meta">{readiness?.state !== "ready" && "You can set up replies and try examples for free. "}{readiness?.reason || "Check the AI connection."}</p>
            {inboxReadiness?.reason && inboxReadiness.reason !== readiness?.reason && <p className="fm-meta">Inbox · {inboxReadiness.reason}</p>}
            <a className={link} href={settingsHref("/settings/ai")} target="_blank" rel="noopener noreferrer">
                AI settings <ArrowUpRight className="size-3.5" /><span className="sr-only"> (new tab)</span>
            </a>
            {canGenerate && <details>
                <summary className="cursor-pointer text-sm font-medium">Optional AI writing style</summary>
                <p id={id + "-ai"} className="fm-meta py-2">{readiness?.state === "verify" && "This will try your unverified connection. "}Your AI receives business details and writing preferences. Usage charges may apply.</p>
                <FormButton onClick={prepare} aria-describedby={id + "-ai"} disabled={busy} aria-busy={busy} icon={<Sparkles />}>
                    {busy ? "Preparing your style…" : readiness?.state === "verify" ? "Try AI setup" : "Set up with AI"}
                </FormButton>
                {error && <p className="fm-set-status fm-set-status--error" role="alert">{error}</p>}
            </details>}
        </div>
    </div>;
}
