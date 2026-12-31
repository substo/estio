"use client";

import { useEffect, useId, useState } from "react";
import { formButtonClass } from "@/components/form/button";
import { chooseReplySkill, heldIssue, replyStarter, replySkills, stopsOutreach, type ReplyRealm, type ReplyRules } from "@/lib/conversations/reply-rules";
import { CustomerAnswerPractice } from "./customer-answer-practice";
import { canAttempt, generationRoute, routeLabel, type Readiness } from "./reply-setup";
import { testReplySample, getReplyPreviewMessage, listReplyPreviewConversations } from "./actions";

const recentDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const secondaryButton = formButtonClass({ variant: "secondary" });

type Props = { manual: boolean; readiness?: Readiness; realm: ReplyRealm; locationId: string; rules: ReplyRules; editedSkill: { id: string; sample: string }; blockedSkills: string[] };
type Conversations = Awaited<ReturnType<typeof listReplyPreviewConversations>>;
type MessageCheck = Awaited<ReturnType<typeof getReplyPreviewMessage>>;

export function ReplyRulePreview({ manual, readiness, realm, locationId, rules, editedSkill, blockedSkills }: Props) {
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
        setCheck(null);
        getReplyPreviewMessage(locationId, selectedId, rules.setup).then(result => {
            if (!cancelled) setCheck(result);
        }, () => {
            if (!cancelled) setCheck({ success: false, error: "Could not check the latest incoming text." });
        });
        return () => { cancelled = true; };
    }, [attempt, locationId, selectedId, useConversation, rules.setup]);

    function changeSource(conversation: boolean) {
        setUseConversation(conversation);
        setConversations(null);
        setSelectedId("");
        setCheck(null);
    }

    const hasText = useConversation ? check?.success === true : !!sample.trim();
    const selectedSkillId = useConversation ? check?.success && check.skillId : chooseReplySkill(realm, { ...rules, disabledSkills: [] }, sample)?.id;
    const detected = rules.enabled && selectedSkillId ? replySkills(realm).find(skill => skill.id === selectedSkillId) : null;
    const candidate = detected && !rules.disabledSkills.includes(detected.id) ? detected : null;
    const blocked = candidate && blockedSkills.includes(candidate.id);
    const matched = blocked ? null : candidate;
    const instructions = matched ? rules.instructions[matched.id]?.trim() : undefined;
    const style = rules.enabled && hasText ? rules.style.trim() : "";
    const stopped = !useConversation && stopsOutreach(sample);
    const canPractice = !useConversation && hasText && rules.enabled && !stopped && !blocked && (!detected || !!matched);
    const starter = canPractice ? replyStarter(realm, rules, sample) : null;
    let previewStatus = useConversation ? "No skill matched. Review the conversation before replying." : "General enquiry · No specific skill matched.";
    if (stopped) {
        const issue = heldIssue(sample);
        previewStatus = issue ? issue + " Keep outreach on hold." : "Stop request. Review contact preferences before replying.";
    } else if (!rules.enabled) previewStatus = "Reply rules are off.";
    else if (!hasText) previewStatus = useConversation ? "" : "Enter a sample message to see which skill applies.";
    else if (detected && !candidate) previewStatus = "This skill is off.";
    else if (blocked) previewStatus = "An advanced policy disables this skill.";
    else if (matched) previewStatus = `Selected skill · ${matched.title}`;

    return <details className="min-w-0 rounded-xl border border-form-line px-3"
        onToggle={event => { if (!event.currentTarget.open && useConversation) changeSource(false); }}>
        <summary className="fm-h4 cursor-pointer rounded-lg py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--form-focus)]">
            Try an enquiry
        </summary>
        <div className="grid min-w-0 gap-2 pb-3 pt-1.5">
            <p id={`${id}-help`} className="fm-meta">Try a fictional message for free. This preview uses no AI.</p>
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
            {starter && <div className="min-w-0 space-y-2 rounded-xl bg-form-soft p-3 text-sm [overflow-wrap:anywhere]">
                <h4 className="fm-h4">Example only</h4>
                {starter.reply ? <p className="whitespace-pre-wrap rounded-xl bg-form-surface p-3">{starter.reply}</p>
                    : <p>A team member needs to check this question before drafting a reply.</p>}
                <dl className="grid gap-1">
                    {starter.recognized && <div><dt className="font-medium">Recognized</dt><dd>{starter.recognized}</dd></div>}
                    {starter.missing && <div><dt className="font-medium">Missing detail</dt><dd>{starter.missing}</dd></div>}
                    <div><dt className="font-medium">Next step</dt><dd>{starter.next}</dd></div>
                </dl>
                <p className="fm-meta">This example cannot apply custom instructions or check live facts.</p>
            </div>}
            {!useConversation && hasText && !stopped && <CustomerAnswerPractice key={sample} />}
            {(matched || style) && <details open={manual || useConversation}>
                <summary className="cursor-pointer text-sm font-medium">Guidance for AI drafts</summary>
                <dl className="mt-2 grid min-w-0 gap-2 text-sm [overflow-wrap:anywhere]">
                    {matched && <div><dt className="fm-h4">Procedure</dt><dd className="whitespace-pre-wrap">{matched.procedure}</dd></div>}
                    {style && <div><dt className="fm-h4">Writing style</dt><dd className="whitespace-pre-wrap">{style}</dd></div>}
                    {instructions && <div><dt className="fm-h4">Extra instructions</dt><dd className="whitespace-pre-wrap">{instructions}</dd></div>}
                </dl>
            </details>}
            {canPractice && canAttempt(readiness) && <p className="fm-meta">AI practice · {routeLabel(readiness)}. {readiness?.reason}</p>}
            {canPractice && canAttempt(readiness) && <SampleReply key={JSON.stringify([locationId, rules, sample, readiness])}
                sample={sample} locationId={locationId} rules={rules} verify={readiness?.state === "verify"} />}
        </div>
    </details>;
}

export function SampleReply({ locationId, rules, sample, verify }: { locationId: string; rules: ReplyRules; sample: string; verify: boolean }) {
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
        <p id={help} className="fm-meta">Use fictional text only. {verify && "This will try your unverified connection. "}This sends your sample and unsaved guidance to your configured AI. Usage charges may apply. It never contacts a customer.</p>
        <button type="button" className={secondaryButton} aria-describedby={help} onClick={run} disabled={busy}>
            {busy ? "Generating example…" : "Test with AI"}
        </button>
        {result?.success && <div role="status" className="space-y-1">
            <p className="fm-h4">AI draft · {generationRoute(result)}</p>
            <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{result.text}</p>
        </div>}
        {result?.success === false && <p role="alert">{result.error}</p>}
    </div>;
}
