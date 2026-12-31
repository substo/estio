import { auth } from '@clerk/nextjs/server';
import { getRequestAuthRealm } from '@/lib/auth/request-realm';
import { crmVocabulary } from '@/lib/branding/crm-vocabulary';
import { Suspense } from 'react';
import { getLocationContext } from '@/lib/auth/location-context';
import { fetchConversations } from './actions';
import { getDealContexts } from '../deals/actions';
import { ConversationInterface } from './_components/conversation-interface';
import { getConversationFeatureFlags } from '@/lib/feature-flags';
import { canViewLocationContacts, getActiveContactsAccess } from '@/lib/contacts/active-location-access';
import { resolveConversationScope } from '@/lib/conversations/contact-assignment-access';
import Link from 'next/link';
import { EmptyState, FormPage } from '@/components/form/content';

// Force dynamic because we fetch real-time data
export const dynamic = 'force-dynamic';

export default async function ConversationsPage({ searchParams }: { searchParams?: any }) {
    const realm = await getRequestAuthRealm();
    const vocabulary = crmVocabulary(realm);
    const [location, access, { actor }] = await Promise.all([
        getLocationContext(),
        getActiveContactsAccess(),
        auth(),
    ]);

    if (!location || !access || location.id !== access.locationId) {
        return (
            <FormPage width="narrow">
                <EmptyState title="Sign in to see conversations">Your session has ended or no {vocabulary.tenant} is selected. Sign in again, or choose a {vocabulary.tenant}, then come back.</EmptyState>
            </FormPage>
        );
    }

    const resolvedSearchParams =
        searchParams && typeof searchParams.then === 'function'
            ? await searchParams
            : (searchParams || {});
    const selectedConversationId = Array.isArray(resolvedSearchParams?.id)
        ? resolvedSearchParams.id[0]
        : resolvedSearchParams?.id;
    const initialViewFilterParam = Array.isArray(resolvedSearchParams?.view)
        ? resolvedSearchParams.view[0]
        : resolvedSearchParams?.view;
    const initialViewModeParam = Array.isArray(resolvedSearchParams?.mode)
        ? resolvedSearchParams.mode[0]
        : resolvedSearchParams?.mode;
    const initialConversationStatus = initialViewModeParam === 'tasks'
        ? 'tasks'
        : (initialViewFilterParam === 'archived' || initialViewFilterParam === 'trash' || initialViewFilterParam === 'tasks')
            ? initialViewFilterParam
            : 'active';
    const initialViewMode = initialViewModeParam === 'deals' ? 'deals' : 'chats';
    const requestedScope = Array.isArray(resolvedSearchParams?.scope)
        ? resolvedSearchParams.scope[0]
        : resolvedSearchParams?.scope;
    const conversationScope = resolveConversationScope(access, requestedScope);
    const shouldPreloadConversations = initialConversationStatus !== 'tasks';

    // Keep first paint focused on the active conversations path.
    // Deal data is only preloaded when the user lands directly in deal mode.
    const [initialConversationsData, initialDealsData] = await Promise.all([
        shouldPreloadConversations
            ? fetchConversations(initialConversationStatus, selectedConversationId, { scope: conversationScope })
            : Promise.resolve({
                conversations: [],
                hasMore: false,
                nextCursor: null,
                deltaCursor: null,
            }),
        initialViewMode === 'deals' ? getDealContexts(conversationScope) : Promise.resolve([])
    ]);
    const featureFlags = getConversationFeatureFlags(location.id, { locationSmsRelayEnabled: !!(location as any).smsRelayEnabled });

    return (
        <div className="h-full min-h-0 w-full max-w-full min-w-0 overflow-hidden flex flex-col">
            <h1 className="sr-only">Conversations</h1>
            <nav aria-label="Conversation scope" className="flex flex-wrap items-center gap-1 bg-form-soft px-3 py-1.5">
                <span className="fm-meta pr-1">Show</span>
                {canViewLocationContacts(access) ? (
                    <>
                        <Link className="fm-tab" aria-current={conversationScope === 'my' ? 'page' : undefined} href="/admin/conversations?scope=my">My assignments</Link>
                        <Link className="fm-tab" aria-current={conversationScope === 'location' ? 'page' : undefined} href="/admin/conversations?scope=location">{vocabulary.allContacts}</Link>
                    </>
                ) : (
                    <span className="fm-tab" aria-current="page">My assignments</span>
                )}
                {access.role === 'ADMIN' && !actor && (
                    <Link className="fm-link-strong ml-auto inline-flex min-h-11 items-center" href="/settings/conversations?from=crm">Conversation settings</Link>
                )}
            </nav>
            <main className="flex-1 min-h-0 overflow-hidden relative">
                <Suspense fallback={<p role="status" className="fm-meta p-4">Loading conversations…</p>}>
                    <ConversationInterface
                        key={JSON.stringify([realm, location.id, access.userId, conversationScope])}
                        locationId={location.id}
                        accountId={access.userId}
                        initialConversations={initialConversationsData.conversations}
                        initialConversationListPageInfo={{
                            hasMore: !!initialConversationsData.hasMore,
                            nextCursor: initialConversationsData.nextCursor || null,
                            deltaCursor: initialConversationsData.deltaCursor || null,
                        }}
                        initialSelectedConversationId={selectedConversationId || null}
                        initialDeals={initialDealsData}
                        featureFlags={featureFlags}
                        scope={conversationScope}
                    />
                </Suspense>
            </main>
        </div>
    );
}
