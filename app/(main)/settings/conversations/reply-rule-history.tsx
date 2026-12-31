"use client";

import { useEffect, useId, useState } from "react";
import { formButtonClass } from "@/components/form/button";
import {
    AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
    AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { replySkills, type ReplyRealm, type ReplyRules } from "@/lib/conversations/reply-rules";
import { audienceLabel } from "./reply-setup";
import { listReplyRuleHistory, previewReplyRuleVersion } from "./actions";

const savedDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
type History = Awaited<ReturnType<typeof listReplyRuleHistory>>;
type Preview = Awaited<ReturnType<typeof previewReplyRuleVersion>>;

type Props = {
    realm: ReplyRealm;
    locationId: string;
    version: number;
    saving: boolean;
    restore: (historyId: string) => Promise<string | null>;
};

export function ReplyRuleHistory({ realm, locationId, version, saving, restore }: Props) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const [history, setHistory] = useState<History | null>(null);
    const [selected, setSelected] = useState("");
    const [preview, setPreview] = useState<Preview | null>(null);
    const [confirm, setConfirm] = useState(false);
    const [restoreError, setRestoreError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        listReplyRuleHistory(locationId).then(result => {
            if (!cancelled) setHistory(result);
        }, () => {
            if (!cancelled) setHistory({ success: false, error: "Could not load reply rule history. Close and reopen it to try again." });
        });
        return () => { cancelled = true; };
    }, [locationId, open, version]);

    useEffect(() => {
        if (!open || !selected) return;
        let cancelled = false;
        previewReplyRuleVersion(locationId, selected).then(result => {
            if (!cancelled) setPreview(result);
        }, () => {
            if (!cancelled) setPreview({ success: false, error: "Could not preview these rules. Choose a version to try again." });
        });
        return () => { cancelled = true; };
    }, [locationId, open, selected]);

    async function confirmRestore() {
        setRestoreError(null);
        const error = await restore(selected);
        if (error) setRestoreError(error);
        else setConfirm(false);
    }

    return <details className="min-w-0 rounded-lg bg-[var(--form-surface)] px-3" onToggle={event => {
        setOpen(event.currentTarget.open);
        if (!event.currentTarget.open) {
            setHistory(null);
            setSelected("");
            setPreview(null);
        }
    }}>
        <summary className="fm-h4 cursor-pointer rounded-lg py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--form-focus)]">
            Reply rule history
        </summary>
        <div className="grid min-w-0 gap-2 pb-3">
            {!history && <p className="fm-meta" role="status">Loading saved versions…</p>}
            {history?.success === false && <p className="fm-meta" role="alert">{history.error}</p>}
            {history?.success && !history.entries.length && <p className="fm-meta" role="status">No reply rules have been saved yet.</p>}
            {history?.success && history.entries.length > 0 && <>
                <label className="fm-h4" htmlFor={`${id}-version`}>Version to preview</label>
                <select id={`${id}-version`} className="fm-field max-w-full" disabled={saving} value={selected} onChange={event => {
                    setSelected(event.target.value);
                    setPreview(null);
                }}>
                    <option value="">Choose a saved version</option>
                    {history.entries.map(({ id, savedAt }) => <option key={id} value={id}>{savedDate.format(new Date(savedAt))}</option>)}
                    <option value="defaults">Initial defaults</option>
                </select>
            </>}
            {selected && !preview && <p className="fm-meta" role="status">Loading this version…</p>}
            {preview?.success === false && <p className="fm-meta" role="alert">{preview.error}</p>}
            {preview?.success && <>
                <SavedRules realm={realm} rules={preview.rules} />
                <div>
                    <AlertDialog open={confirm} onOpenChange={value => {
                        if (saving) return;
                        setRestoreError(null);
                        setConfirm(value);
                    }}>
                        <AlertDialogTrigger asChild>
                            <button type="button" className={formButtonClass({ variant: "secondary" })} disabled={saving}>Restore this version</button>
                        </AlertDialogTrigger>
                        <AlertDialogContent className="max-h-[90dvh] w-[min(94vw,30rem)] overflow-y-auto rounded-xl font-form">
                            <AlertDialogTitle>Restore these reply rules?</AlertDialogTitle>
                            <AlertDialogDescription>This saves the selected rules as a new version and replaces any unsaved edits.</AlertDialogDescription>
                            {restoreError && <p className="fm-set-status fm-set-status--error" role="alert">{restoreError}</p>}
                            <AlertDialogFooter>
                                <AlertDialogCancel disabled={saving}>Cancel</AlertDialogCancel>
                                <button type="button" className={formButtonClass({ variant: "primary" })} disabled={saving} onClick={confirmRestore}>
                                    {saving ? "Restoring…" : "Restore reply rules"}
                                </button>
                            </AlertDialogFooter>
                        </AlertDialogContent>
                    </AlertDialog>
                </div>
            </>}
        </div>
    </details>;
}

function SavedRules({ realm, rules }: { realm: ReplyRealm; rules: ReplyRules }) {
    return <dl className="grid min-w-0 gap-2 text-sm [overflow-wrap:anywhere]">
        <div><dt className="fm-h4">Audience</dt><dd>{audienceLabel(realm, rules.setup)}</dd></div>
        <div><dt className="fm-h4">Reply rules for drafts</dt><dd>{rules.enabled ? "On" : "Off"}</dd></div>
        <div><dt className="fm-h4">Writing style</dt><dd className="whitespace-pre-wrap">{rules.style || "Default"}</dd></div>
        <div><dt className="fm-h4">Follow-up reminder</dt><dd>{rules.followUpDays ? `${rules.followUpDays} days` : "Off"}</dd></div>
        {replySkills(realm).map(skill => {
            const disabled = rules.disabledSkills.includes(skill.id);
            const instructions = rules.instructions[skill.id];
            if (!disabled && !instructions) return null;
            return <div key={skill.id}>
                <dt className="fm-h4">{skill.title} {disabled && "(off)"}</dt>
                {instructions && <dd className="whitespace-pre-wrap">{instructions}</dd>}
            </div>;
        })}
    </dl>;
}
