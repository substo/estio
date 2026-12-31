'use client';

import type { ComponentProps } from 'react';

import { MessagesSquare } from 'lucide-react';
import { ChatWindow } from './chat-window';

type ChatWindowProps = ComponentProps<typeof ChatWindow>;

interface ChatWorkspacePaneProps extends Omit<ChatWindowProps, 'conversation' | 'onBack' | 'onOpenMissionControl'> {
    activeConversation: ChatWindowProps['conversation'] | null;
    isMobileViewport: boolean;
    onBack: NonNullable<ChatWindowProps['onBack']>;
    onOpenMissionControl: NonNullable<ChatWindowProps['onOpenMissionControl']>;
}

export function ChatWorkspacePane({
    activeConversation,
    isMobileViewport,
    onBack,
    onOpenMissionControl,
    ...chatWindowProps
}: ChatWorkspacePaneProps) {
    if (!activeConversation) {
        return (
            <div className="h-full min-h-0 flex flex-col items-center justify-center gap-2 px-6 text-center bg-form-soft">
                <div className="mb-2 grid size-14 place-items-center rounded-2xl bg-form-surface text-form-body shadow-sm">
                    <MessagesSquare aria-hidden strokeWidth={1.5} className="size-7" />
                </div>
                <h2 className="text-base font-semibold text-form-ink">Select a conversation</h2>
                <p className="max-w-[30ch] text-sm text-form-muted">Open a chat to read messages, draft a reply or plan a follow-up.</p>
            </div>
        );
    }

    return (
        <ChatWindow
            key={activeConversation.id}
            conversation={activeConversation}
            onBack={isMobileViewport ? onBack : undefined}
            onOpenMissionControl={isMobileViewport ? onOpenMissionControl : undefined}
            {...chatWindowProps}
        />
    );
}
