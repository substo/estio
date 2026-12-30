"use client";

import { useEffect, useId, useState } from "react";
import { formButtonClass } from "@/components/form/button";
import { chooseReplySkill, defaultReplyRules, replySkills, type ReplyRealm, type ReplyRules } from "@/lib/conversations/reply-rules";
import { testReplySample, getReplyPreviewMessage, listReplyPreviewConversations } from "./actions";

const recentDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const secondaryButton = formButtonClass({ variant: "secondary" });

type Props = { realm: ReplyRealm; locationId: string; rules: ReplyRules; editedSkill: { id: string; sample: string }; blockedSkills: string[] };
type Conversations = Awaited<ReturnType<typeof listReplyPreviewConversations>>;
type MessageCheck = Awaited<ReturnType<typeof getReplyPreviewMessage>>;

export function ReplyRulePreview({ realm, locationId, rules, editedSkill, blockedSkills }: Props) {
    const id = useId();
    const [samples, setSamples] = useState<Record<string, string>>({});
    const sample = samples[editedSkill.id] ?? editedSkill.sample;
    function setSample(value: string) {
        setSamples(previous => ({ ...previous, [editedSkill.id]: value }));
    }
    const [useConversation, setUseConversation] = useState(false);
    const [conversations, setConversations] = useState<Conversations | null>(null);
    const [selectedId, setSelectedId] = useState("");
    const [check, setCheck] = useState<MessageCheck | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!useConversation) return;
        let cancelled = false;
        listReplyPreviewConversations(locationId).then(result => {
            if (!cancelled) setConversations(result);
        }, () => {
            if (!cancelled) setConversations({ success: false, error: "Could not load recent conversations." });
        });
        return () => { cancelled = true; };
    }, [locationId, useConversation]);

    useEffect(() => {
        if (!useConversation || !selectedId) return;
        let cancelled = false;
        getReplyPreviewMessage(locationId, selectedId).then(result => {
            if (!cancelled) setCheck(result);
        }, () => {
            if (!cancelled) setCheck({ success: false, error: "Could not check the latest incoming text." });
        });
        return () => { cancelled = true; };
    }, [attempt, locationId, selectedId, useConversation]);

    function changeSource(conversation: boolean) {
        setUseConversation(conversation);
        setConversations(null);
        setSelectedId("");
        setCheck(null);
    }

    const hasText = useConversation ? check?.success === true : !!sample.trim();
    const selectedSkillId = useConversation ? check?.success && check.skillId : chooseReplySkill(realm, defaultReplyRules, sample)?.id;
    const detected = rules.enabled && selectedSkillId ? replySkills(realm).find(skill => skill.id === selectedSkillId) : null;
    const candidate = detected && !rules.disabledSkills.includes(detected.id) ? detected : null;
    const blocked = candidate && blockedSkills.includes(candidate.id);
    const matched = blocked ? null : candidate;
    const instructions = matched ? rules.instructions[matched.id]?.trim() : undefined;
    const style = rules.enabled && hasText ? rules.style.trim() : "";
    let previewStatus = "No reply skill applies to this message.";
    if (!rules.enabled) previewStatus = "Reply rules are off.";
    else if (!hasText) previewStatus = useConversation ? "" : "Enter a sample message to see which skill applies.";
    else if (blocked) previewStatus = "An advanced policy disables this skill.";
    else if (matched) previewStatus = `Selected skill · ${matched.title}`;

    return <details className="min-w-0 rounded-lg bg-[var(--form-surface)] px-3"
        onToggle={event => { if (!event.currentTarget.open && useConversation) changeSource(false); }}>
        <summary className="fm-h4 cursor-pointer rounded-lg py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--form-focus)]">
            Preview reply rules
        </summary>
        <div className="grid min-w-0 gap-2 pb-3">
            <p id={`${id}-help`} className="fm-meta">Check which skill matches English phrases. This check uses your unsaved rules and a fixed example. It runs without a model.</p>
            {!useConversation && <>
                <label className="fm-h4" htmlFor={`${id}-sample`}>Sample customer message</label>
                <textarea id={`${id}-sample`} className="fm-field border border-[var(--form-line)]" rows={2} maxLength={2000}
                    aria-describedby={`${id}-help`} value={sample} onChange={event => setSample(event.target.value)} />
            </>}
            <div className="flex flex-wrap gap-2">
                {!useConversation && sample !== editedSkill.sample && <button type="button" className={secondaryButton}
                    onClick={() => setSample(editedSkill.sample)}>Reset sample</button>}
                <button type="button" className={secondaryButton} onClick={() => changeSource(!useConversation)}>
                    {useConversation ? "Use a sample message" : "Use a recent conversation"}
                </button>
            </div>
            {useConversation && <>
                <label className="fm-h4" htmlFor={`${id}-conversation`}>Recent conversation</label>
                <select id={`${id}-conversation`} className="fm-field max-w-full" value={selectedId} disabled={!conversations?.success || !conversations.conversations.length}
                    aria-describedby={`${id}-help`} onChange={event => {
                        setSelectedId(event.target.value);
                        setCheck(null);
                    }}>
                    <option value="">Choose a conversation</option>
                    {conversations?.success && conversations.conversations.map(row => <option key={row.id} value={row.id}>
                        {row.label} · {recentDate.format(new Date(row.lastMessageAt))}
                    </option>)}
                </select>
                <p className="fm-meta">The preview checks the latest incoming text. It keeps the message out of these settings.</p>
                {!conversations && <p className="fm-meta" role="status">Loading recent conversations…</p>}
                {conversations?.success && !conversations.conversations.length && <p className="fm-meta" role="status">No recent conversations have incoming text.</p>}
                {conversations?.success === false && <p className="fm-meta" role="alert">{conversations.error}</p>}
                {selectedId && !check && <p className="fm-meta" role="status">Checking the latest incoming text…</p>}
                {check?.success === false && <p className="fm-meta" role="alert">{check.error}</p>}
                {selectedId && check && <button type="button" className={secondaryButton} onClick={() => {
                    setCheck(null);
                    setAttempt(value => value + 1);
                }}>Check again</button>}
            </>}
            <p className={matched ? "fm-h4" : "fm-meta"} role="status">{previewStatus}</p>
            {matched && matched.id !== editedSkill.id && <p className="fm-meta">
                This message matches a different skill. Choose {matched.title} in Reply skill to edit its guidance.
            </p>}
            {detected && !candidate && <p className="fm-meta">
                {detected.title} is off. {detected.id !== editedSkill.id && "Choose it in Reply skill. "}
                Select <strong>Use this skill</strong> to test it before saving.
            </p>}
            {(matched || style) && <dl className="grid min-w-0 gap-2 text-sm [overflow-wrap:anywhere]">
                {matched && <>
                    <div><dt className="fm-h4">Procedure</dt><dd className="whitespace-pre-wrap">{matched.procedure}</dd></div>
                    <div><dt className="fm-h4">Example reply</dt><dd className="whitespace-pre-wrap">{matched.example}</dd></div>
                </>}
                {style && <div><dt className="fm-h4">Writing style</dt><dd className="whitespace-pre-wrap">{style}</dd></div>}
                {instructions && <div><dt className="fm-h4">Extra instructions</dt><dd className="whitespace-pre-wrap">{instructions}</dd></div>}
            </dl>}
            {!useConversation && matched && <SampleReply key={JSON.stringify([locationId, rules, sample])}
                sample={sample} locationId={locationId} rules={rules} />}
        </div>
    </details>;
}

function SampleReply({ locationId, rules, sample }: { locationId: string; rules: ReplyRules; sample: string }) {
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Awaited<ReturnType<typeof testReplySample>>>();
    const help = useId();
    async function run() {
        if (busy) return;
        setBusy(true);
        setResult(undefined);
        try { setResult(await testReplySample(locationId, rules, sample)); }
        catch { setResult({ success: false, error: "Could not confirm the test. Check usage before retrying." }); }
        finally { setBusy(false); }
    }
    return <div className="space-y-2 border-t pt-3">
        <p id={help} className="fm-meta">Use fictional text only. This sends your sample and unsaved guidance to your configured AI. Usage charges may apply. It never contacts a customer.</p>
        <button type="button" className={secondaryButton} aria-describedby={help} onClick={run} disabled={busy}>
            {busy ? "Generating example…" : "Test with AI"}
        </button>
        {result?.success && <div role="status" className="space-y-1">
            <p className="fm-h4">Test reply · {result.model}</p>
            <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{result.text}</p>
        </div>}
        {result?.success === false && <p role="alert">{result.error}</p>}
    </div>;
}
