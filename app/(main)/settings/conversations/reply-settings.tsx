"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { formButtonClass } from "@/components/form/button";
import { replySkills, type ReplyRules } from "@/lib/conversations/reply-rules";
import { ReplySetup } from "./reply-setup";
import { ReplyProposals } from "./reply-proposals";
import { reviewReplyProposal, restoreReplyRuleVersion, saveReplyRules } from "./actions";
import { ReplyRuleHistory } from "./reply-rule-history";
import { ReplyRulePreview } from "./reply-rule-preview";

type ReplySettingsProps = {
    realm: "estio" | "substo";
    locationId: string;
    initial: ReplyRules;
    version: number;
    blockedSkills?: string[];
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
    const [preparing, setPreparing] = useState(false);
    const [manual, setManual] = useState(false);
    const [savedRules, setSavedRules] = useState(initial);
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState<{ error: boolean; message: string } | null>(null);
    const inFlight = useRef(false);
    const savedStyle = savedRules.style;
    const dirty = JSON.stringify(rules) !== JSON.stringify(savedRules) || followUpDays !== String(savedRules.followUpDays);
    const selectedSkill = skills.find(skill => skill.id === selectedId);

    function updateRules(changes: Partial<ReplyRules>) {
        setRules(previous => ({ ...previous, ...changes }));
        setNotice(null);
    }

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (preparing || inFlight.current) return;
        inFlight.current = true;
        setSaving(true);
        setNotice(null);
        try {
            const result = await saveReplyRules(locationId, savedVersion, { ...rules, followUpDays: Number(followUpDays) });
            if (result.success) {
                const next = { ...rules, followUpDays: Number(followUpDays) };
                setRules(next);
                setSavedRules(next);
                setFollowUpDays(String(next.followUpDays));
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

    async function restore(historyId: string) {
        if (preparing || inFlight.current) return "Wait for the current save to finish.";
        inFlight.current = true;
        setSaving(true);
        setNotice(null);
        try {
            const result = await restoreReplyRuleVersion(locationId, savedVersion, historyId);
            if (!result.success) return result.error;
            setSavedRules(result.rules);
            setRules(result.rules);
            setFollowUpDays(String(result.rules.followUpDays));
            setSavedVersion(result.version);
            setNotice({ error: false, message: "Reply rules restored as a new version." });
            return null;
        } catch {
            return "Could not confirm the restore. Your edits are still here.";
        } finally {
            inFlight.current = false;
            setSaving(false);
        }
    }

    async function review(id: string, decision: "approve" | "dismiss") {
        if (preparing || inFlight.current) return "Wait for the current save to finish.";
        if (decision === "approve" && rules.style !== savedStyle) return "Save your writing style before approving a rule.";
        inFlight.current = true;
        setSaving(true);
        setNotice(null);
        try {
            const response = await reviewReplyProposal(locationId, id, savedVersion, decision);
            if (!response.success) return response.error;
            if (response.result) {
                const { style, version } = response.result;
                setRules(previous => ({ ...previous, style }));
                setSavedRules(previous => ({ ...previous, style }));
                setSavedVersion(version);
            }
            setNotice({ error: false, message: response.result ? "Team rule added to writing style." : "Suggestion dismissed." });
            return null;
        } catch {
            return "Could not confirm the change. Reload to check the latest version.";
        } finally {
            inFlight.current = false;
            setSaving(false);
        }
    }

    return <section id={`${id}-reply-settings`} className="min-w-0">
        <h2 className="sr-only">Reply settings</h2>
        <form className="min-w-0 space-y-4 rounded-2xl border border-form-line bg-form-surface p-4 sm:p-6" onSubmit={save}>
            <fieldset disabled={saving || preparing} className="min-w-0 space-y-4">
                <legend className="sr-only">Reply rules</legend>
                {!rules.enabled && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-form-soft p-3 text-sm">
                    Reply guidance is off. Drafts will ignore these settings.
                    <button type="button" className="font-medium underline" onClick={() => updateRules({ enabled: true })}>Turn on guidance</button>
                </div>}
                <ReplySetup key={savedVersion} realm={realm} locationId={locationId} style={rules.style} savedStyle={savedStyle}
                    onChange={style => updateRules({ style })} busy={preparing} onBusy={setPreparing} />
                <details open={manual} onToggle={event => setManual(event.currentTarget.open)}
                    className="border-t border-form-line pt-4">
                    <summary className="cursor-pointer text-sm font-medium text-form-body">Customize style, skills and follow-ups</summary>
                    <div className="mt-4 grid min-w-0 gap-4">
                        <label className="fm-h4 flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-[var(--form-surface)] px-3">
                            <input type="checkbox" checked={rules.enabled} className={checkbox} onChange={event => updateRules({ enabled: event.target.checked })} />
                            Use reply rules for drafts
                        </label>

                        <div className="grid min-w-0 gap-1">
                            <p className="fm-meta">Keep customer details out of shared guidance. Check facts before sending a reply.</p>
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
                            <input id={`${id}-follow-up`} className="fm-field max-w-24" onInvalid={() => setManual(true)} type="number" inputMode="numeric" min={0} max={30} step={1} required
                                aria-describedby={`${id}-follow-up-help`} value={followUpDays} onChange={event => {
                                    setFollowUpDays(event.target.value);
                                    setNotice(null);
                                }} />
                        </div>

                        {selectedSkill && <ReplyRulePreview realm={realm} locationId={locationId} rules={rules}
                            editedSkill={selectedSkill} blockedSkills={blockedSkills} />}
                        <a className={`fm-meta rounded-sm underline underline-offset-2 ${focusRing}`} href="/settings/ai?from=crm">AI order in Settings</a>
                    </div>
                </details>
            </fieldset>

            {(dirty || manual || saving) && <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="fm-meta">{dirty ? "Unsaved changes" : "Applies to your team’s drafts"}</p>
                <button type="submit" className={formButtonClass({ variant: "primary" })} aria-busy={saving} aria-disabled={saving || preparing} disabled={preparing}>
                    {saving ? "Saving…" : "Save reply settings"}
                </button>
            </div>}
            {notice?.error && <p className="fm-set-status fm-set-status--error [overflow-wrap:anywhere]" role="alert">{notice.message}</p>}
            <p className={notice && !notice.error ? "fm-set-status" : "sr-only"} role="status">{notice && !notice.error ? notice.message : ""}</p>
        </form>
        <details className="mt-3 px-1">
            <summary className="cursor-pointer py-2 text-sm font-medium text-form-body">Team suggestions and version history</summary>
            <ReplyProposals locationId={locationId} saving={saving || preparing} review={review} />
            <ReplyRuleHistory realm={realm} locationId={locationId} version={savedVersion} saving={saving || preparing} restore={restore} />
        </details>
    </section>;
}
