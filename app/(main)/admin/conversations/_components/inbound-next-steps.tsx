"use client";

import { useEffect, useState } from "react";
import { ConversationTaskReview } from "./conversation-task-review";
import { Button } from "@/components/ui/button";
import { useCrmRealm } from "../../_components/crm-realm";
import { MacReplyReview } from "./mac-reply-review";
import { CustomerAnswerLookup } from "./customer-answer-lookup";
import { StaffKnowledgeLookup } from "./staff-knowledge-lookup";
import type { Conversation, Message } from "@/lib/ghl/conversations";
import { getConversationStarter, type StarterRequest } from "../starter-actions";
import { ViewingCalendar } from "./viewing-calendar";
import { ReplyReview } from "./reply-review";
import { conversationBrief, inboundSource } from "./inbound-next-step";

type Props = {
    conversationId: string;
    contactId: string;
    body: string;
    channel?: StarterRequest["channel"];
    conversation: Conversation;
    messages: readonly Message[];
    accountId: string;
    onReviewProposal?: (kind: "viewing" | "requirements") => void;
    useDraft?: (text: string) => void;
    requestDraft?: () => Promise<string | null>;
};

export function InboundNextSteps({ conversationId, contactId, body, channel, conversation, messages, accountId, onReviewProposal, requestDraft, useDraft: insertReply }: Props) {
    const realm = useCrmRealm();
    const [expanded, setExpanded] = useState(false);
    const latestMessageId = inboundSource(conversation, messages)?.id;
    const local = conversation.id === conversationId && conversation.contactId === contactId
        ? conversationBrief(conversation, messages, realm) : null;
    const [steps, setSteps] = useState<NonNullable<Awaited<ReturnType<typeof getConversationStarter>>>["brief"]>(null);
    const [failed, setFailed] = useState(false);
    const locationId = conversation.locationId;

    useEffect(() => {
        if (!expanded || !latestMessageId) return;
        let cancelled = false;
        setFailed(false);
        setSteps(null);
        void getConversationStarter({ locationId, accountId, conversationId, contactId, latestMessageId, channel })
            .then(result => {
                if (cancelled) return;
                if (result?.brief) setSteps(result.brief);
                else setFailed(true);
            }, () => { if (!cancelled) setFailed(true); });
        return () => { cancelled = true; };
    }, [expanded, locationId, accountId, conversationId, contactId, latestMessageId, channel]);

    if (!local || !latestMessageId || local.request !== body.trim()) return null;
    const target = { locationId, accountId, conversationId, contactId, latestMessageId, channel };

    return (
        <div className="flex flex-wrap items-center gap-1 px-2 text-xs">
            <Button type="button" variant="ghost" size="sm" aria-expanded={expanded}
                onClick={() => { setSteps(null); setExpanded(value => !value); }}>{expanded ? "Hide next steps" : "Next steps"}</Button>
            <ReplyReview target={target} requestDraft={requestDraft} useDraft={insertReply} />
            <ConversationTaskReview key={JSON.stringify([realm, target, body])}
                target={target} body={body} contactName={conversation.contactName} />
            {expanded && !steps && (failed
                ? <p role="alert">Could not check the current conversation. Reopen the chat to try again.</p>
                : <p role="status">Checking team rules…</p>)}
            {expanded && steps && <section aria-label="Next steps" className="min-w-0 basis-full space-y-2 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
                <p className="line-clamp-3"><strong>Latest request</strong> · {local.request}</p>
                <p><strong>Prior agreements</strong> · {local.earlier
                    ? "Check this earlier message and any later changes."
                    : "Check the visible messages for any promises or changes."}</p>
                {local.earlier && <blockquote className="max-h-28 overflow-y-auto whitespace-pre-wrap border-l-2 pl-2" tabIndex={0}>
                    {local.earlier.direction === "inbound" ? "Contact" : "Team"} · {new Date(local.earlier.dateAdded).toLocaleString()}
                    {"\n"}{local.earlier.body.trim()}
                </blockquote>}
                <p><strong>Details to verify</strong> · {steps.missing}</p>
                <p><strong>Next step</strong> · {steps.next}</p>
                <div className="flex flex-wrap gap-2">
                    {steps.proposal && onReviewProposal && <Button type="button" variant="outline" size="sm"
                        onClick={() => { if (steps.proposal) onReviewProposal(steps.proposal); }}>
                        {steps.proposal === "viewing" ? "Review viewings" : "Review requirements"}
                    </Button>}
                    {realm === "estio" && steps.proposal === "viewing" &&
                        <ViewingCalendar key={JSON.stringify([target, body])} target={target} />}
                    <MacReplyReview target={target} />
                    <CustomerAnswerLookup target={target} />
                    <StaffKnowledgeLookup locationId={locationId} accountId={accountId} />
                </div>
            </section>}
        </div>
    );
}
