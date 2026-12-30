import { readSnoozes, saveSnoozes, snoozeEvent, snoozeKey } from "@/lib/conversations/attention-snooze";
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { fetchConversationAttention } from "../attention-actions";
import type { AttentionView } from "@/lib/conversations/attention";

const views = {
    all: { label: "All", empty: "", reason: "" },
    reply: { label: "Needs reply", empty: "Chats appear here when the contact sent the last message.", reason: "Received" },
    ready: { label: "AI ready", empty: "New AI suggestions appear here for your review.", reason: "Draft ready" },
    waiting: { label: "Waiting", empty: "Chats appear here when you sent the last message.", reason: "You sent" },
    due: { label: "Follow up due", empty: "Due tasks and any waiting reminders appear here.", reason: "Task due" },
    snoozed: { label: "Snoozed", empty: "Chats you snooze on this browser appear here.", reason: "Returns" },
};

type View = AttentionView | "all";
type Page = Awaited<ReturnType<typeof fetchConversationAttention>>;
export type AttentionScope = { locationId?: string; accountId?: string; scope?: "my" | "location" };

export function useConversationAttention(
    { locationId, accountId, scope }: AttentionScope, enabled: boolean, selecting: boolean,
) {
    const [choice, setChoice] = useState<View>("all");
    const [offset, setOffset] = useState(0);
    const [revision, setRevision] = useState(0);
    const [page, setPage] = useState<Page & { key: string; offset: number; revision: number }>();
    const [failure, setFailure] = useState<string>();
    const view = enabled ? choice : "all";
    const key = JSON.stringify([locationId, accountId, scope, view]);
    const request = JSON.stringify([key, offset, revision]);
    const current = page?.key === key ? page : undefined;
    const failed = failure === request;
    const busy = view !== "all" && !failed && (current?.offset !== offset || current?.revision !== revision);

    function change(next: View) {
        setChoice(next);
        setOffset(0);
        setRevision(value => value + 1);
        setPage(undefined);
    }

    useEffect(() => {
        if (view === "all" || !locationId || !accountId || !scope) {
            setChoice("all");
            setPage(undefined);
            setOffset(0);
            return;
        }
        let ignore = false;
        const storage = snoozeKey(accountId, locationId);
        const snoozes = readSnoozes(storage);
        fetchConversationAttention({ locationId, accountId, scope, view, offset, snoozes }).then(result => {
            if (!ignore && result.woke?.length) {
                const saved = readSnoozes(storage);
                const remaining = saved.filter(s => !result.woke.some(w => w.id === s.id && w.inbound === s.inbound && w.until === s.until));
                if (remaining.length !== saved.length) {
                    try { saveSnoozes(storage, remaining); } catch { /* Server still ignores changed counts. */ }
                }
            }
            if (ignore) return;
            setPage(previous => {
                const prior = offset && previous?.key === key ? previous.rows : [];
                const rows = new Map([...prior, ...result.rows].map(row => [row.conversation.id, row]));
                return { ...result, rows: [...rows.values()], key, offset, revision };
            });
        }).catch(() => {
            if (ignore) return;
            setPage(undefined);
            setFailure(request);
        });
        return () => { ignore = true; };
    }, [locationId, accountId, scope, view, key, offset, revision, request]);

    useEffect(() => {
        if (!accountId || !locationId || selecting || view === "all") return;
        const storage = snoozeKey(accountId, locationId);
        function reset(event: Event) {
            if (event instanceof StorageEvent && event.key && event.key !== storage) return;
            setOffset(0);
            setRevision(value => value + 1);
        }
        window.addEventListener(snoozeEvent, reset);
        window.addEventListener("storage", reset);
        return () => {
            window.removeEventListener(snoozeEvent, reset);
            window.removeEventListener("storage", reset);
        };
    }, [accountId, locationId, selecting, view]);

    // Recheck the first page when the operator returns. Leave bulk selection
    // and deeper pages stable until an explicit refresh.
    useEffect(() => {
        if (view === "all" || selecting || offset || busy || failed) return;
        function refresh() {
            if (document.visibilityState === "visible") setRevision(value => value + 1);
        }
        window.addEventListener("focus", refresh);
        const timer = window.setInterval(refresh, 60_000);
        return () => {
            window.removeEventListener("focus", refresh);
            window.clearInterval(timer);
        };
    }, [view, selecting, offset, busy, failed]);

    const control = enabled && (
        <div className="flex items-center gap-1 border-b px-2 py-1 text-xs text-form-body">
            <label className="flex min-w-0 flex-1 items-center gap-2 pl-1">
                <span className="text-form-muted">Show</span>
                <select
                    aria-label="Chat view"
                    className="h-9 min-w-0 flex-1 rounded-md border border-form-line bg-form-surface px-2 font-medium focus-visible:outline-form-accent"
                    disabled={selecting}
                    value={view}
                    onChange={event => change(event.target.value as View)}
                >
                    {Object.entries(views).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}
                </select>
            </label>
            {view !== "all" && (
                <button type="button" aria-label="Refresh chats" disabled={busy || selecting}
                    className="grid size-9 place-items-center rounded-md hover:bg-form-soft focus-visible:outline-form-accent"
                    onClick={() => change(view)}>
                    <RefreshCw className="size-4" />
                </button>
            )}
        </div>
    );
    return {
        control, busy, failed, active: view !== "all", ...views[view],
        rows: current?.rows ?? [], hasMore: current?.hasMore ?? false,
        loadMore: () => current && setOffset(current.nextOffset),
        retry: () => change(view),
    };
}
