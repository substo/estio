import Link from 'next/link';
import db from '@/lib/db';
import { getLocationContext } from '@/lib/auth/location-context';
import {
    listFeedInboxFeedOptions,
    listFeedInboxProperties,
    type FeedInboxMissingFilter,
    type FeedInboxScope,
} from '@/lib/properties/feed-inbox-repository';
import { EmptyState, FormPage } from '@/components/form/content';
import { formButtonClass } from '@/components/form/button';
import { FeedInboxFilters } from './_components/feed-inbox-filters';
import { FeedInboxTable } from './_components/feed-inbox-table';

export const dynamic = 'force-dynamic';

interface PageProps {
    searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

const FEED_INBOX_SCOPES: FeedInboxScope[] = ['needs-review', 'all-feed'];
const FEED_INBOX_MISSING: FeedInboxMissingFilter[] = ['all', 'any_critical', 'no_price', 'no_description', 'no_location', 'no_images'];

function isScope(value: string): value is FeedInboxScope {
    return FEED_INBOX_SCOPES.includes(value as FeedInboxScope);
}

function isMissingFilter(value: string): value is FeedInboxMissingFilter {
    return FEED_INBOX_MISSING.includes(value as FeedInboxMissingFilter);
}

export default async function FeedInboxPage(props: PageProps) {
    const searchParams = await props.searchParams;
    const location = await getLocationContext();

    if (!location) {
        return (
            <FormPage width="narrow">
                <EmptyState title="The Feed inbox cannot open">
                    The app could not find your Location. Sign out and sign in again, or choose a Location first.
                </EmptyState>
            </FormPage>
        );
    }

    const limit = 25;
    const skip = typeof searchParams.skip === 'string' ? parseInt(searchParams.skip, 10) || 0 : 0;
    const q = typeof searchParams.q === 'string' ? searchParams.q : undefined;
    const feedId = typeof searchParams.feedId === 'string' ? searchParams.feedId : undefined;
    const status = typeof searchParams.status === 'string' ? searchParams.status : undefined;
    const publicationStatus = typeof searchParams.publicationStatus === 'string' ? searchParams.publicationStatus : undefined;
    const rawScope = typeof searchParams.scope === 'string' ? searchParams.scope : undefined;
    const scope = rawScope && isScope(rawScope) ? rawScope : 'needs-review';
    const rawMissing = typeof searchParams.missing === 'string' ? searchParams.missing : undefined;
    const missing = rawMissing && isMissingFilter(rawMissing) ? rawMissing : 'all';

    let result: Awaited<ReturnType<typeof listFeedInboxProperties>> | null = null;
    let feeds: Awaited<ReturnType<typeof listFeedInboxFeedOptions>> = [];
    let timeZone: string | null = null;
    try {
        const [list, feedOptions, locationRow] = await Promise.all([
            listFeedInboxProperties(location.id, { limit, skip, q, feedId, status, publicationStatus, scope, missing }),
            listFeedInboxFeedOptions(location.id),
            db.location.findUnique({ where: { id: location.id }, select: { timeZone: true } }),
        ]);
        result = list;
        feeds = feedOptions;
        timeZone = locationRow?.timeZone ?? null;
    } catch (error) {
        console.error('Feed inbox failed to load:', error);
    }

    const hasFilters = Boolean(q || feedId || status || publicationStatus || missing !== 'all' || scope !== 'needs-review');

    return (
        <FormPage width="page">
            <header className="fm-page-head">
                <div style={{ display: 'grid', gap: '0.25rem' }}>
                    <h1 className="fm-title fm-title--compact">Feed inbox</h1>
                    <p className="fm-meta">
                        {result
                            ? `${result.total} ${result.total === 1 ? 'listing' : 'listings'} ${scope === 'needs-review' ? 'waiting for review' : 'from XML feeds'}${hasFilters && scope === 'needs-review' ? ' (filtered)' : ''}`
                            : 'Could not load the listings'}
                    </p>
                </div>
                <Link href="/admin/properties" className={formButtonClass({ variant: 'surface' })}>Back to properties</Link>
            </header>

            <FeedInboxFilters feeds={feeds} />

            {result ? (
                <FeedInboxTable
                    items={result.items}
                    total={result.total}
                    limit={limit}
                    skip={skip}
                    locationId={location.id}
                    timeZone={timeZone}
                    hasFilters={hasFilters}
                    hasFeeds={feeds.length > 0}
                    scope={scope}
                />
            ) : (
                <div className="fm-panel fm-panel--danger" role="alert">
                    <h2 className="fm-h3">Could not load the Feed inbox</h2>
                    <p className="fm-body">Reload the page. If it keeps happening, try again later.</p>
                    <div><Link href="/admin/properties/feed-inbox" className={formButtonClass({ variant: 'surface', size: 'sm' })}>Try again</Link></div>
                </div>
            )}
        </FormPage>
    );
}
