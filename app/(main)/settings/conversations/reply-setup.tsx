"use client";

import { ArrowUpRight, Sparkles, Loader2, Check } from "lucide-react";
import { useId, useState } from "react";
import { formButtonClass } from "@/components/form/button";
import { replySkills, type ReplyRealm } from "@/lib/conversations/reply-rules";
import { suggestReplyStyle } from "./actions";

const tones = [
    { name: "Friendly", style: "Write in a warm, conversational voice. Acknowledge the request and ask one helpful question. Use everyday words.",
        viewing: "Happy to help! What time on Friday would work for you?", call: "Thanks for getting in touch! What time on Friday suits you?" },
    { name: "Professional", style: "Use a courteous, professional tone. Give a clear answer first. Ask for the next detail without assuming agreement.",
        viewing: "Thank you for your interest. What time would you prefer for a viewing on Friday?", call: "Thank you for your enquiry. What time on Friday would suit you for a call?" },
    { name: "Brief", style: "Keep replies short and direct. Skip the introduction. Ask only for the most important missing detail.",
        viewing: "What time on Friday for the viewing?", call: "What time on Friday for the call?" },
];

type Suggestion = Extract<Awaited<ReturnType<typeof suggestReplyStyle>>, { success: true }>;

export function ReplySetup({ realm, locationId, style, savedStyle, onChange, busy, onBusy }: {
    realm: ReplyRealm; locationId: string; style: string; savedStyle: string;
    onChange: (style: string) => void; busy: boolean; onBusy: (busy: boolean) => void;
}) {
    const id = useId();
    const [suggestion, setSuggestion] = useState<Suggestion>();
    const [error, setError] = useState("");
    const [previous, setPrevious] = useState<string>();
    const proposed = suggestion?.style === style ? suggestion : undefined;
    const tone = tones.find(value => value.style === style);
    const example = proposed?.example ?? (realm === "estio" ? tone?.viewing : tone?.call);
    const profileHref = realm === "estio" ? "/admin/onboarding?update=1" : "/studio/onboarding?update=1";
    function choose(next: string) {
        setError("");
        if (style !== next) {
            setPrevious(style);
            onChange(next);
        }
    }
    async function prepare() {
        if (busy) return;
        setError("");
        onBusy(true);
        try {
            const result = await suggestReplyStyle(locationId);
            if (!result.success) { setError(result.error); return; }
            setSuggestion(result);
            choose(result.style);
        } catch {
            setError("We lost the connection. Your settings are unchanged. Check AI usage before trying again.");
        } finally {
            onBusy(false);
        }
    }

    return <div className="min-w-0 space-y-4">
        <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:items-center md:gap-6">
            <div className="min-w-0 space-y-3">
                <h2 className="text-xl font-semibold tracking-tight text-form-ink">How should replies sound?</h2>
                <p className="text-sm leading-relaxed text-form-body">
                    Get a style and sample reply based on your business profile. Your team decides what to send.
                </p>
                <button type="button" className={formButtonClass({ variant: "primary" })} onClick={prepare}
                    aria-describedby={id} disabled={busy} aria-busy={busy}>
                    {busy ? <Loader2 className="size-4 motion-safe:animate-spin" /> : <Sparkles className="size-4" />}
                    {busy ? "Preparing your style…" : "Set up with AI"}
                </button>
                <p id={id} className="fm-meta">Your AI receives business details and writing preferences. Usage charges may apply.</p>
                <a className="inline-flex items-center gap-1 text-xs font-medium text-form-body underline underline-offset-4" href={profileHref}>
                    Review business profile <ArrowUpRight className="size-3.5" />
                </a>
            </div>
            <div className="min-w-0 space-y-3 rounded-2xl bg-form-soft p-4" aria-live="polite">
                {style && !example ? <>
                    <h3 className="fm-h4">{style === savedStyle ? "Current style" : "Your edits"}</h3>
                    <p className="max-h-44 overflow-y-auto whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{style}</p>
                </> : <>
                    <p className="text-xs font-medium text-form-muted">{proposed ? "AI example" : tone ? tone.name + " example" : "Example conversation"}</p>
                    <p className="mr-5 w-fit rounded-2xl rounded-bl-sm bg-form-surface px-3 py-2 text-sm text-form-ink">
                        {proposed?.sample ?? replySkills(realm)[0].sample}
                    </p>
                    <p key={example} className="ml-auto w-fit max-w-[94%] rounded-2xl rounded-br-sm bg-form-accent px-3 py-2 text-sm text-[var(--form-on-accent)] [overflow-wrap:anywhere] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1">
                        {example ?? (realm === "estio" ? tones[0].viewing : tones[0].call)}
                    </p>
                </>}
                {proposed && <p className="fm-meta">{proposed.usedProfile ? "Based on your business profile" : "No writing details yet. This uses a general style."} · {proposed.model}</p>}
            </div>
        </div>
        {error && <p className="fm-set-status fm-set-status--error" role="alert">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 w-full text-sm text-form-body sm:w-auto">Or choose a tone</span>
            {tones.map(value => <button key={value.name} type="button" aria-pressed={tone === value}
                className="inline-flex min-h-9 items-center gap-1 rounded-full border border-form-line px-2.5 text-xs sm:px-3 sm:text-[13px] font-medium hover:bg-form-soft aria-pressed:bg-form-ink aria-pressed:text-form-surface"
                onClick={() => choose(value.style)}>
                {tone === value && <Check className="size-3.5" />}{value.name}
            </button>)}
        </div>
        {example && style !== savedStyle && <div className="space-y-2 border-t border-form-line pt-3">
            <h3 className="fm-h4">Suggested writing style</h3>
            <p className="text-sm [overflow-wrap:anywhere]">{style}</p>
            {savedStyle && <details>
                <summary className="cursor-pointer text-sm font-medium">Saving replaces your current style. Compare first</summary>
                <p className="mt-2 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{savedStyle}</p>
            </details>}
            {previous !== undefined && <button type="button" className="fm-meta underline underline-offset-4"
                onClick={() => { onChange(previous); setPrevious(undefined); }}>Undo style change</button>}
        </div>}
    </div>;
}
