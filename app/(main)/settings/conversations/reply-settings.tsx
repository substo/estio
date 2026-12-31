"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { formButtonClass } from "@/components/form/button";
import { replySkills, type ReplyRules } from "@/lib/conversations/reply-rules";
import { audienceLabel, generalSample, suggestedJobs, ReplySetup, type SetupProfile, type Readiness } from "./reply-setup";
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
    accountId?: string;
    setupProfile?: SetupProfile;
    readiness?: Readiness;
    inboxReadiness?: Readiness;
};

const focusRing = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--form-focus)]";
const checkbox = `size-4 shrink-0 accent-[var(--form-ink)] ${focusRing}`;

export function ReplySettings(props: ReplySettingsProps) {
    return <ReplySettingsForm key={JSON.stringify([props.accountId, props.realm, props.locationId])} {...props} />;
}

function ReplySettingsForm({ accountId, realm, locationId, initial, version, blockedSkills = [], setupProfile, readiness, inboxReadiness }: ReplySettingsProps) {
    const router = useRouter();
    const manualDetails = useRef<HTMLDetailsElement>(null);
    const id = useId();
    const [rules, setRules] = useState(initial);
    const skills = replySkills(realm).filter(skill => skill.id !== "product_help" ||
        rules.setup?.role === "product" || rules.setup?.role === "mixed");
    const [savedVersion, setSavedVersion] = useState(version);
    const [followUpDays, setFollowUpDays] = useState(String(initial.followUpDays));
    const [selectedId, setSelectedId] = useState(() => initialSkill(realm, initial, blockedSkills));
    const [unconfirmed, setUnconfirmed] = useState<ReplyRules>();
    const [preparing, setPreparing] = useState(false);
    const [manual, setManual] = useState(false);
    const [savedRules, setSavedRules] = useState(initial);
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState<{ error: boolean; message: string } | null>(null);
    const inFlight = useRef(false);
    const savedStyle = savedRules.style;
    const changes = describeChanges(realm, savedRules, rules, followUpDays);
    const dirty = changes.length > 0;
    const selectedSkill = skills.find(skill => skill.id === selectedId) ?? skills[0];
    const newer = version > savedVersion;

    // Keep edits in this tab only. A server refresh also rechecks access and the active account.
    useEffect(() => {
        function refresh() { router.refresh(); }
        window.addEventListener("focus", refresh);
        return () => window.removeEventListener("focus", refresh);
    }, [router]);

    useEffect(() => {
        if (!newer || saving) return;
        const confirmed = unconfirmed && !describeChanges(realm, initial, unconfirmed, String(unconfirmed.followUpDays)).length;
        if (dirty && !confirmed) return;
        setSavedVersion(version);
        setSavedRules(initial);
        if (!dirty) {
            setRules(initial);
            if (initial.setup?.role !== rules.setup?.role) setSelectedId(initialSkill(realm, initial, blockedSkills));
            setFollowUpDays(String(initial.followUpDays));
        }
        setUnconfirmed(undefined);
        const current = !describeChanges(realm, initial, rules, followUpDays).length;
        setNotice(confirmed ? { error: false, message: current
            ? "Checked the saved version. Your changes are saved."
            : "The earlier save succeeded. Review your newer edits before saving." } : null);
    }, [blockedSkills, dirty, followUpDays, initial, newer, realm, rules, saving, unconfirmed, version]);

    function adjust() {
        if (!manualDetails.current) return;
        manualDetails.current.open = true;
        manualDetails.current.querySelector("textarea")?.focus();
    }

    function updateRules(changes: Partial<ReplyRules>) {
        setRules(previous => ({ ...previous, ...changes }));
        setNotice(null);
    }

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (preparing || inFlight.current || newer || !dirty) return;
        inFlight.current = true;
        setSaving(true);
        setNotice(null);
        const next = { ...rules, followUpDays: Number(followUpDays) };
        setUnconfirmed(undefined);
        try {
            const result = await saveReplyRules(locationId, savedVersion, next);
            if (result.success) {
                setRules(next);
                setSavedRules(next);
                setFollowUpDays(String(next.followUpDays));
                setSavedVersion(result.version);
                setNotice({ error: false, message: "Reply settings saved." });
            } else {
                setNotice({ error: true, message: result.error });
                setUnconfirmed(next);
                router.refresh();
            }
        } catch {
            setNotice({ error: true, message: "Could not confirm the save. Your edits are still here." });
            setUnconfirmed(next);
            router.refresh();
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
            setSelectedId(initialSkill(realm, result.rules, blockedSkills));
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
                    Writing guidance is off. Audience and contact restrictions still apply.
                    <button type="button" className="font-medium underline" onClick={() => updateRules({ enabled: true })}>Turn on guidance</button>
                </div>}
                <ReplySetup key={savedVersion} accountId={accountId} version={savedVersion} dirty={dirty || newer || !!unconfirmed}
                    realm={realm} locationId={locationId} rules={rules} savedStyle={savedStyle}
                    profile={setupProfile} readiness={readiness} inboxReadiness={inboxReadiness} blockedSkills={blockedSkills}
                    onChange={updateRules} onSelect={setSelectedId} onAdjust={adjust} busy={preparing} onBusy={setPreparing} />
                {selectedSkill && <ReplyRulePreview realm={realm} locationId={locationId} rules={rules} readiness={readiness} manual={manual}
                    editedSkill={selectedId === generalSample.id ? generalSample : selectedSkill} blockedSkills={blockedSkills} />}
                <details ref={manualDetails} open={manual} onToggle={event => setManual(event.currentTarget.open)}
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
                                <select id={`${id}-skill`} className="fm-field max-w-full" value={selectedId === generalSample.id ? "" : selectedSkill.id} onChange={event => setSelectedId(event.target.value)}>
                                    {selectedId === generalSample.id && <option value="" disabled>Choose a skill</option>}
                                    {skills.map(skill => <option key={skill.id} value={skill.id}>{skill.title}</option>)}
                                </select>
                            </div>
                            {selectedId !== generalSample.id && <div className="grid min-w-0 gap-2 rounded-lg border border-[var(--form-line)] p-3">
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
                            </div>}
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
                    </div>
                </details>
            </fieldset>

            {newer && dirty && !saving && <div role="alert" className="space-y-2 rounded-xl bg-form-soft p-3 text-sm">
                <p>Someone changed these settings. Your edits are still here. Review the latest version before copying your changes.</p>
                <details><summary className="cursor-pointer">Compare with the latest version</summary>
                    <Changes changes={describeChanges(realm, initial, rules, followUpDays)} />
                </details>
                <a className="inline-block underline" href="/settings/conversations" target="_blank" rel="noopener noreferrer">
                    Open latest settings in a new tab
                </a>
            </div>}
            {dirty && <div className="space-y-3 border-t border-form-line pt-3">
                <h3 className="fm-h4">Review changes</h3>
                <Changes changes={changes} />
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="fm-meta">Your team reviews replies. Nothing is sent.</p>
                    <button type="submit" className={formButtonClass({ variant: "primary" })} aria-busy={saving}
                        aria-disabled={saving || preparing || newer} disabled={preparing || (newer && !saving)}>
                        {saving ? "Saving…" : "Save for team"}
                    </button>
                </div>
            </div>}
            {notice?.error && !newer && <p className="fm-set-status fm-set-status--error [overflow-wrap:anywhere]" role="alert">{notice.message}</p>}
            <p className={notice && !notice.error ? "fm-set-status" : "sr-only"} role="status">{notice && !notice.error ? notice.message : ""}</p>
        </form>
        <details className="mt-3 px-1">
            <summary className="cursor-pointer py-2 text-sm font-medium text-form-body">Team suggestions and version history</summary>
            <ReplyProposals realm={realm} rules={savedRules} version={savedVersion} blockedSkills={blockedSkills} readiness={readiness}
                locationId={locationId} saving={saving || preparing} review={review} />
            <ReplyRuleHistory realm={realm} locationId={locationId} version={savedVersion} saving={saving || preparing} restore={restore} />
        </details>
    </section>;
}

function initialSkill(realm: ReplySettingsProps["realm"], rules: ReplyRules, blocked: string[]) {
    if (!rules.setup) return replySkills(realm)[0]?.id ?? "";
    return suggestedJobs(realm, rules, blocked)[0]?.id ?? generalSample.id;
}

function describeChanges(realm: ReplySettingsProps["realm"], before: ReplyRules, after: ReplyRules, days: string) {
    const changes: { label: string; from: string; to: string }[] = [];
    function add(label: string, from: string, to: string) {
        if (from !== to) changes.push({ label, from, to });
    }
    const state = (enabled: boolean) => enabled ? "On" : "Off";
    add("Reply guidance", state(before.enabled), state(after.enabled));
    add("Audience", audienceLabel(realm, before.setup), audienceLabel(realm, after.setup));
    if (before.setup && after.setup) add("Profile version", String(before.setup.profileVersion), String(after.setup.profileVersion));
    add("Writing style", before.style, after.style);
    add("Follow-up days", String(before.followUpDays), days);
    for (const { id, title } of replySkills(realm)) {
        add(title, state(!before.disabledSkills.includes(id)), state(!after.disabledSkills.includes(id)));
        add(title + " instructions", before.instructions[id] ?? "", after.instructions[id] ?? "");
    }
    return changes;
}

function Changes({ changes }: { changes: ReturnType<typeof describeChanges> }) {
    return <dl className="grid gap-2 text-sm [overflow-wrap:anywhere]">
        {changes.map(({ label, from, to }) => <div key={label}>
            <dt className="font-medium">{label}</dt>
            <dd className="whitespace-pre-wrap"><span className="text-form-muted">Before · </span>{from || "None"}</dd>
            <dd className="whitespace-pre-wrap"><span className="text-form-muted">After · </span>{to || "None"}</dd>
        </div>)}
    </dl>;
}
