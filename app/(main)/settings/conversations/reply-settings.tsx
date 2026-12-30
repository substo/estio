"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { formButtonClass } from "@/components/form/button";
import { chooseReplySkill, replySkills, type ReplyRules } from "@/lib/conversations/reply-rules";
import { SettingsCard } from "../_components/settings-ui";
import { saveReplyRules } from "./actions";

type ReplySettingsProps = {
    realm: "estio" | "substo";
    locationId: string;
    initial: ReplyRules;
    version: number;
    blockedSkills?: string[];
};

const sampleMessages = {
    estio: "Hi, can I book a viewing for Friday?",
    substo: "Hi, can we schedule a call for Friday?",
};

const focusRing = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--form-focus)]";
const checkbox = `size-4 shrink-0 accent-[var(--form-ink)] ${focusRing}`;

export function ReplySettings(props: ReplySettingsProps) {
    return <ReplySettingsForm key={`${props.realm}:${props.locationId}`} {...props} />;
}

function ReplySettingsForm({ realm, locationId, initial, version, blockedSkills = [] }: ReplySettingsProps) {
    const id = useId();
    const skills = replySkills(realm);
    const [rules, setRules] = useState(initial);
    const [savedVersion, setSavedVersion] = useState(version);
    const [followUpDays, setFollowUpDays] = useState(String(initial.followUpDays));
    const [selectedId, setSelectedId] = useState(skills[0]?.id ?? "");
    const [sample, setSample] = useState(sampleMessages[realm]);
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState<{ error: boolean; message: string } | null>(null);
    const inFlight = useRef(false);
    const selectedSkill = skills.find(skill => skill.id === selectedId);
    const sampleMessage = sample.trim();
    const candidate = sampleMessage && rules.enabled ? chooseReplySkill(realm, rules, sampleMessage) : null;
    const blocked = candidate && blockedSkills.includes(candidate.id);
    const matchedSkill = blocked ? null : candidate;
    const previewInstructions = matchedSkill ? rules.instructions[matchedSkill.id]?.trim() : undefined;
    const previewStyle = rules.enabled && sampleMessage ? rules.style.trim() : "";
    let previewStatus = "No reply skill applies to this message.";
    if (!rules.enabled) previewStatus = "Reply rules are off.";
    else if (!sampleMessage) previewStatus = "Enter a sample message to see which skill applies.";
    else if (blocked) previewStatus = "An advanced policy disables this skill.";
    else if (matchedSkill) previewStatus = `Selected skill · ${matchedSkill.title}`;

    function updateRules(changes: Partial<ReplyRules>) {
        setRules(previous => ({ ...previous, ...changes }));
        setNotice(null);
    }

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (inFlight.current) return;
        inFlight.current = true;
        setSaving(true);
        setNotice(null);
        try {
            const result = await saveReplyRules(locationId, savedVersion, { ...rules, followUpDays: Number(followUpDays) });
            if (result.success) {
                setSavedVersion(result.version);
                setNotice({ error: false, message: "Reply settings saved." });
            } else {
                setNotice({ error: true, message: result.error });
            }
        } catch {
            setNotice({ error: true, message: "Could not confirm the save. Your edits are still here." });
        } finally {
            inFlight.current = false;
            setSaving(false);
        }
    }

    return <SettingsCard id={`${id}-reply-settings`} title="Reply settings" help="Help your team draft clear replies and agree on the next step.">
        <form className="min-w-0 space-y-3" onSubmit={save}>
            <fieldset disabled={saving} className="min-w-0 space-y-3">
                <legend className="sr-only">Reply rules</legend>
                <label className="fm-h4 flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-[var(--form-surface)] px-3">
                    <input type="checkbox" checked={rules.enabled} className={checkbox} onChange={event => updateRules({ enabled: event.target.checked })} />
                    Use reply rules for drafts
                </label>

                <div className="grid min-w-0 gap-1">
                    <label className="fm-h4" htmlFor={`${id}-style`}>Writing style</label>
                    <textarea id={`${id}-style`} className="fm-field" rows={2} maxLength={2000} value={rules.style}
                        placeholder="For example, use short sentences and a friendly tone."
                        onChange={event => updateRules({ style: event.target.value })} />
                </div>

                {selectedSkill && <div className="grid min-w-0 gap-2">
                    <div className="grid min-w-0 gap-1">
                        <label className="fm-h4" htmlFor={`${id}-skill`}>Reply skill</label>
                        <select id={`${id}-skill`} className="fm-field max-w-full" value={selectedId} onChange={event => setSelectedId(event.target.value)}>
                            {skills.map(skill => <option key={skill.id} value={skill.id}>{skill.title}</option>)}
                        </select>
                    </div>
                    <div className="grid min-w-0 gap-2 rounded-lg border border-[var(--form-line)] p-3">
                        <label className="fm-h4 flex min-h-8 cursor-pointer items-center gap-2">
                            <input type="checkbox" className={checkbox} checked={!rules.disabledSkills.includes(selectedSkill.id)}
                                onChange={event => updateRules({ disabledSkills: event.target.checked
                                    ? rules.disabledSkills.filter(skillId => skillId !== selectedSkill.id)
                                    : [...rules.disabledSkills, selectedSkill.id] })} />
                            Use this skill
                        </label>
                        <p className="fm-meta">{selectedSkill.summary}</p>
                        {blockedSkills.includes(selectedSkill.id) && <p className="fm-meta">An advanced policy disables this skill. After changing that policy, reload the preview.</p>}
                        <div className="grid min-w-0 gap-1">
                            <label className="fm-h4" htmlFor={`${id}-instructions`}>Extra instructions for {selectedSkill.title}</label>
                            <textarea key={selectedSkill.id} id={`${id}-instructions`} className="fm-field" rows={2} maxLength={2000}
                                value={rules.instructions[selectedSkill.id] ?? ""}
                                onChange={event => updateRules({ instructions: { ...rules.instructions, [selectedSkill.id]: event.target.value } })} />
                        </div>
                    </div>
                </div>}

                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="grid min-w-0 gap-1">
                        <label className="fm-h4" htmlFor={`${id}-follow-up`}>Follow-up reminder (days)</label>
                        <p id={`${id}-follow-up-help`} className="fm-meta">Show open chats in Follow up due after 1 to 30 days without a reply to a recorded outgoing message. Use 0 for off. No messages are sent.</p>
                    </div>
                    <input id={`${id}-follow-up`} className="fm-field max-w-24" type="number" inputMode="numeric" min={0} max={30} step={1} required
                        aria-describedby={`${id}-follow-up-help`} value={followUpDays} onChange={event => {
                            setFollowUpDays(event.target.value);
                            setNotice(null);
                        }} />
                </div>

                <div className="space-y-1 border-t border-[var(--form-line)] pt-3">
                    <h3 className="fm-h4">When to stop</h3>
                    <p className="fm-meta">Respect requests to stop contact. Ask for missing details. Leave sensitive decisions and commitments for your team.</p>
                    <p className="fm-meta"><strong>Review every draft.</strong> Your team decides what to share and when.</p>
                </div>

                <details className="min-w-0 rounded-lg bg-[var(--form-surface)] px-3">
                    <summary className={`fm-h4 cursor-pointer rounded-lg py-3 ${focusRing}`}>Preview reply rules</summary>
                    <div className="grid min-w-0 gap-2 pb-3">
                        <p id={`${id}-sample-help`} className="fm-meta">Use a made-up message. This check runs here without an AI request.</p>
                        <label className="fm-h4" htmlFor={`${id}-sample`}>Sample customer message</label>
                        <textarea id={`${id}-sample`} className="fm-field border border-[var(--form-line)]" rows={2} maxLength={2000}
                            aria-describedby={`${id}-sample-help`} value={sample} onChange={event => setSample(event.target.value)} />
                        <p className={matchedSkill ? "fm-h4" : "fm-meta"} role="status">{previewStatus}</p>
                        {(matchedSkill || previewStyle) && <dl className="grid min-w-0 gap-2 text-sm [overflow-wrap:anywhere]">
                            {matchedSkill && <>
                                <div><dt className="fm-h4">Procedure</dt><dd className="whitespace-pre-wrap">{matchedSkill.procedure}</dd></div>
                                <div><dt className="fm-h4">Example reply</dt><dd className="whitespace-pre-wrap">{matchedSkill.example}</dd></div>
                            </>}
                            {previewStyle && <div><dt className="fm-h4">Writing style</dt><dd className="whitespace-pre-wrap">{previewStyle}</dd></div>}
                            {previewInstructions && <div><dt className="fm-h4">Extra instructions</dt><dd className="whitespace-pre-wrap">{previewInstructions}</dd></div>}
                        </dl>}
                    </div>
                </details>
            </fieldset>

            <div className="flex flex-wrap items-center justify-between gap-2">
                <a className={`fm-meta rounded-sm underline underline-offset-2 ${focusRing}`} href="/settings/ai?from=crm">AI order in Settings</a>
                <button type="submit" className={formButtonClass({ variant: "primary" })} aria-busy={saving} aria-disabled={saving}>
                    {saving ? "Saving…" : "Save reply settings"}
                </button>
            </div>
            {notice?.error && <p className="fm-set-status fm-set-status--error [overflow-wrap:anywhere]" role="alert">{notice.message}</p>}
            <p className={notice && !notice.error ? "fm-set-status" : "sr-only"} role="status">{notice && !notice.error ? notice.message : ""}</p>
        </form>
    </SettingsCard>;
}
