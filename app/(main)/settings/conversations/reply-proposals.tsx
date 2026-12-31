"use client";

import { useId, useRef, useState } from "react";
import { formButtonClass } from "@/components/form/button";
import { chooseReplySkill, replySkills, type ReplyRealm, type ReplyRules } from "@/lib/conversations/reply-rules";
import { listReplyProposals } from "./actions";
import { SampleReply } from "./reply-rule-preview";
import { canAttempt, generalSample, routeLabel, type Readiness } from "./reply-setup";

type Report = Extract<Awaited<ReturnType<typeof listReplyProposals>>, { success: true }>;
type Context = {
    realm: ReplyRealm; locationId: string; version: number; rules: ReplyRules;
    blockedSkills: string[]; readiness?: Readiness;
};

export function ReplyProposals({ saving, review, ...context }: Context & {
    saving: boolean;
    review: (id: string, decision: "approve" | "dismiss") => Promise<string | null>;
}) {
    const [report, setReport] = useState<Report>();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const request = useRef(0);

    async function refresh() {
        const attempt = ++request.current;
        setLoading(true);
        setError("");
        try {
            const data = await listReplyProposals(context.locationId);
            if (attempt !== request.current) return;
            if (data.success) setReport(data);
            else { setReport(undefined); setError(data.error); }
        } catch {
            if (attempt !== request.current) return;
            setReport(undefined);
            setError("Could not load team suggestions. Close and reopen to retry.");
        } finally { if (attempt === request.current) setLoading(false); }
    }

    async function decide(id: string, decision: "approve" | "dismiss") {
        const attempt = request.current;
        const problem = await review(id, decision);
        if (attempt !== request.current) return;
        if (problem) setError(problem);
        else await refresh();
    }
    return <details className="border-t border-[var(--form-line)] py-3" onToggle={event => {
        if (event.target !== event.currentTarget) return;
        if (event.currentTarget.open) void refresh();
        else {
            request.current++;
            setLoading(false);
            setReport(undefined);
            setError("");
        }
    }}>
        <summary className="fm-h4 cursor-pointer">Team rule suggestions</summary>
        <p className="fm-meta my-2">Approval changes the writing style for everyone in this workspace, across all contacts.
            Check for private details first. Use version history to undo a change.</p>
        {loading && <p role="status">Loading suggestions…</p>}
        {error && <p role="alert">{error}</p>}
        {report && !loading && <>
            <p className="fm-meta">{report.approved} approved · {report.dismissed} dismissed</p>
            {!report.pending.length && <p className="fm-meta">No suggestions waiting for review.</p>}
            {report.pending.map(row => {
                const text = row.feedbackReason?.trim();
                const style = [context.rules.style, text].filter(Boolean).join("\n");
                const tooLong = style.length > 2000;
                return <div key={row.id} className="my-3 min-w-0 space-y-3 border-t pt-3 text-sm [overflow-wrap:anywhere]">
                    <div><h4 className="fm-h4">Proposed rule</h4><p className="whitespace-pre-wrap">{text}</p></div>
                    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                        <div className="min-w-0"><h5 className="fm-h4">Saved style · version {context.version}</h5>
                            <p className="whitespace-pre-wrap">{context.rules.style || "No writing style saved."}</p></div>
                        <div className="min-w-0"><h5 className="fm-h4">Style after approval</h5>
                            <p className="whitespace-pre-wrap">{style}</p></div>
                    </div>
                    {tooLong ? <p role="alert">Shorten the saved style first. The combined limit is 2,000 characters.</p>
                        : !context.rules.enabled ? <p className="fm-meta">Reply rules are off. Approval saves the style but leaves rules off.</p>
                        : <CompareExamples key={context.version} {...context} style={style} />}
                    <div className="flex flex-wrap gap-2">
                        <button className={formButtonClass({ variant: "primary" })} type="button" disabled={saving || tooLong || !text}
                            onClick={() => void decide(row.id, "approve")}>Approve and add to style</button>
                        <button className={formButtonClass({ variant: "secondary" })} type="button" disabled={saving}
                            onClick={() => void decide(row.id, "dismiss")}>Dismiss</button>
                    </div>
                </div>;
            })}
        </>}
    </details>;
}

function CompareExamples({ realm, rules, style, blockedSkills, locationId, readiness }: Context & { style: string }) {
    const id = useId();
    const [selection, setSelection] = useState("");
    const skills = replySkills(realm).filter(skill => !blockedSkills.includes(skill.id) &&
        chooseReplySkill(realm, rules, skill.sample)?.id === skill.id);
    const samples = skills.map(skill => skill.sample);
    if (!chooseReplySkill(realm, { ...rules, disabledSkills: [] }, generalSample.sample)) samples.push(generalSample.sample);
    const sample = samples.includes(selection) ? selection : samples[0];
    if (!sample) return <p className="fm-meta">No example is available for the enabled skills.</p>;

    return <details className="min-w-0 rounded-xl bg-form-soft px-3">
        <summary className="cursor-pointer py-2 font-medium">Compare example replies</summary>
        <div className="grid min-w-0 gap-2 pb-3">
            <label htmlFor={id} className="fm-h4">Fictional enquiry</label>
            <select id={id} className="fm-field min-w-0 max-w-full" value={sample} onChange={event => setSelection(event.target.value)}>
                {samples.map(value => <option key={value} value={value}>{value}</option>)}
            </select>
            <p>{sample}</p>
            {canAttempt(readiness) ? <>
                <p className="fm-meta">AI practice · {routeLabel(readiness)}. Check the rule for private details before testing.
                    Each test makes one request. Neither test changes team settings.</p>
                <div className="grid min-w-0 gap-3 sm:grid-cols-2" key={JSON.stringify([sample, readiness])}>
                    {[rules, { ...rules, style }].map((candidate, index) =>
                        <fieldset key={index} className="min-w-0">
                            <legend className="fm-h4">{index ? "With proposed rule" : "With saved style"}</legend>
                            <SampleReply locationId={locationId} rules={candidate} sample={sample} verify={readiness?.state === "verify"} />
                        </fieldset>)}
                </div>
            </> : <p className="fm-meta">AI practice is unavailable. Review the style change above.</p>}
        </div>
    </details>;
}
