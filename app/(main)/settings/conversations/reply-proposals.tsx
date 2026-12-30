"use client";

import { useState } from "react";
import { formButtonClass } from "@/components/form/button";
import { listReplyProposals } from "./actions";

type Report = Extract<Awaited<ReturnType<typeof listReplyProposals>>, { success: true }>;

export function ReplyProposals({ locationId, saving, review }: {
    locationId: string; saving: boolean;
    review: (id: string, decision: "approve" | "dismiss") => Promise<string | null>;
}) {
    const [report, setReport] = useState<Report>();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    async function refresh() {
        setLoading(true);
        setError("");
        try {
            const data = await listReplyProposals(locationId);
            if (data.success) setReport(data);
            else { setReport(undefined); setError(data.error); }
        } catch { setReport(undefined); setError("Could not load team suggestions. Close and reopen to retry."); }
        finally { setLoading(false); }
    }

    async function decide(id: string, decision: "approve" | "dismiss") {
        const problem = await review(id, decision);
        if (problem) setError(problem);
        else await refresh();
    }
    return <details className="border-t border-[var(--form-line)] py-3" onToggle={event => {
        if (event.currentTarget.open && !loading) void refresh();
        else if (!event.currentTarget.open) setReport(undefined);
    }}>
        <summary className="fm-h4 cursor-pointer">Team rule suggestions</summary>
        <p className="fm-meta my-2">Approval adds a line to the saved writing style for everyone. Check for private details first. Use version history to undo a change.</p>
        {loading && <p role="status">Loading suggestions…</p>}
        {error && <p role="alert">{error}</p>}
        {report && !loading && <>
            <p className="fm-meta">{report.approved} approved · {report.dismissed} dismissed</p>
            {!report.pending.length && <p className="fm-meta">No suggestions waiting for review.</p>}
            {report.pending.map(row => <div key={row.id} className="my-3 space-y-2 border-t pt-3">
                <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{row.feedbackReason}</p>
                <div className="flex flex-wrap gap-2">
                    <button className={formButtonClass({ variant: "primary" })} type="button" disabled={saving}
                        onClick={() => void decide(row.id, "approve")}>Approve and add to style</button>
                    <button className={formButtonClass({ variant: "secondary" })} type="button" disabled={saving}
                        onClick={() => void decide(row.id, "dismiss")}>Dismiss</button>
                </div>
            </div>)}
        </>}
    </details>;
}
