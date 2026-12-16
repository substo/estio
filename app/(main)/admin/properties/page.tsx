import { Suspense } from 'react';
import db from '@/lib/db';
import { listProperties, listPropertyOwners } from '@/lib/properties/repository';
import { PropertyTable } from '@/components/properties/property-table';
import { PropertyFilters } from '@/components/properties/property-filters';
import Link from 'next/link';
import { EmptyState, FormPage } from '@/components/form/content';
import { formButtonClass } from '@/components/form/button';
import { getVisiblePropertyImageMedia } from '@/lib/properties/property-media-ai';
import type { PropertyCover } from '@/components/properties/property-table';
import { getStudioAccess } from '@/lib/studio/access';
import { generatePreviewToken } from '@/lib/jwt-utils';
import { isPrecisionRemoveEnabledForLocation } from "@/lib/ai/property-image-precision-remove-config";
import { filterPropertyRelationshipsToLocation } from '@/lib/properties/property-relationship-boundary';

export const dynamic = 'force-dynamic';

interface PageProps {
    searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

import { getLocationContext } from '@/lib/auth/location-context';

type PropertyView = 'inventory' | 'feed-inbox' | 'feed-managed' | 'all';

const PROPERTY_VIEWS: PropertyView[] = ['inventory', 'feed-inbox', 'feed-managed', 'all'];

function isPropertyView(value: string): value is PropertyView {
    return PROPERTY_VIEWS.includes(value as PropertyView);
}

export default async function PropertiesPage(props: PageProps) {
    const searchParams = await props.searchParams;

    // Get location context (supports both GHL-connected and standalone users)
    const location = await getLocationContext();


    if (!location) {
        return (
            <FormPage width="narrow">
                <EmptyState title="Properties cannot open">
                    The app could not find your Location. Sign out and sign in again, or choose a Location first.
                </EmptyState>
            </FormPage>
        );
    }

    const previewToken = generatePreviewToken(location.id);
    const [precisionRemoveEnabled, settingsAccess] = await Promise.all([
        isPrecisionRemoveEnabledForLocation(location.id),
        getStudioAccess(location.id),
    ]);
    const canConfigureProperties = settingsAccess?.role === "ADMIN";

    // Parse search params
    const limit = 12;
    const skip = typeof searchParams.skip === 'string' ? (parseInt(searchParams.skip, 10) || 0) : 0;
    const q = typeof searchParams.q === 'string' ? searchParams.q : undefined;
    const rawView = typeof searchParams.view === 'string' ? searchParams.view : undefined;
    const view = rawView && isPropertyView(rawView) ? rawView : undefined;

    // Filters
    const publicationStatus = typeof searchParams.publicationStatus === 'string' ? searchParams.publicationStatus : undefined;
    const status = typeof searchParams.status === 'string' ? searchParams.status : undefined;
    const goal = typeof searchParams.goal === 'string' ? searchParams.goal : undefined;
    const locationFilter = typeof searchParams.location === 'string' ? searchParams.location : undefined;
    const locations = typeof searchParams.locations === 'string' ? searchParams.locations.split(',') : undefined;
    const areas = typeof searchParams.areas === 'string' ? searchParams.areas.split(',') : undefined;
    const min_price = typeof searchParams.min_price === 'string' ? parseInt(searchParams.min_price) : undefined;
    const max_price = typeof searchParams.max_price === 'string' ? parseInt(searchParams.max_price) : undefined;
    const min_bedrooms = typeof searchParams.min_bedrooms === 'string' ? parseInt(searchParams.min_bedrooms) : undefined;
    const bedrooms = typeof searchParams.bedrooms === 'string' ? searchParams.bedrooms.split(',') : undefined;
    const category = typeof searchParams.category === 'string' ? searchParams.category : undefined;
    const subtype = typeof searchParams.subtype === 'string' ? searchParams.subtype : undefined;
    const categories = typeof searchParams.categories === 'string' ? searchParams.categories.split(',') : undefined;
    const types = typeof searchParams.types === 'string' ? searchParams.types.split(',') : undefined;
    const features = typeof searchParams.features === 'string' ? searchParams.features.split(',') : undefined;
    const condition = typeof searchParams.condition === 'string' ? searchParams.condition : undefined;
    const source = typeof searchParams.source === 'string' ? searchParams.source : undefined;
    const filterBy = typeof searchParams.filterBy === 'string' ? searchParams.filterBy : undefined;
    const ownerId = typeof searchParams.owner === 'string' ? searchParams.owner : undefined;
    const reference = typeof searchParams.reference === 'string' ? searchParams.reference : undefined;

    let data: any[] = [];
    let total = 0;
    let covers: Record<string, PropertyCover> = {};
    let owners: { id: string; name: string }[] = [];
    const timeZone = (await db.location.findUnique({ where: { id: location.id }, select: { timeZone: true } }))?.timeZone ?? null;
    let error = null;

    // Data for Property Form (Dropdowns)
    let contactsData: any[] = [];
    let developersData: any[] = [];
    let managementCompaniesData: any[] = [];
    let projectsData: any[] = [];

    try {
        // Pass location.id as the third argument for standalone fallback
        const response = await listProperties(
            location.ghlAccessToken,
            {
                limit,
                skip,
                q,
                view,
                publicationStatus,
                status,
                goal,
                location: locationFilter,
                locations,
                areas,
                min_price,
                max_price,
                min_bedrooms,
                bedrooms,
                category,
                subtype,
                categories,
                types,
                features,
                condition,
                source,
                filterBy,
                ownerId,
                reference,
            },
            location.id
        );

        owners = await listPropertyOwners(location.id).catch(() => []);

        // Fetch Dropdown Data in parallel using direct DB calls for performance (skip redundant auth check)
        const [contacts, developers, management, projects] = await Promise.all([
            db.contact.findMany({
                where: { locationId: location.id },
                select: { id: true, name: true },
                orderBy: { name: 'asc' },
            }),
            db.company.findMany({
                where: { locationId: location.id, type: 'Developer' },
                select: { id: true, name: true },
                orderBy: { name: 'asc' },
            }),
            db.company.findMany({
                where: { locationId: location.id, type: 'Management' },
                select: { id: true, name: true },
                orderBy: { name: 'asc' },
            }),
            db.project.findMany({
                where: { locationId: location.id },
                orderBy: { name: 'asc' },
            })
        ]);

        contactsData = contacts.map(c => ({ id: c.id, name: c.name || "Unknown Contact" }));
        developersData = developers.map(c => ({ id: c.id, name: c.name || "Unknown Company" }));
        managementCompaniesData = management.map(c => ({ id: c.id, name: c.name || "Unknown Company" }));
        projectsData = projects; // Pass full objects

        data = response.customObjects || [];
        total = response.total || 0;

        // Cover photo and photo count for the cards: one query for the whole page.
        if (data.length > 0) {
            const media = await db.propertyMedia.findMany({
                where: { propertyId: { in: data.map((item) => item.id) }, kind: 'IMAGE' },
                select: { id: true, propertyId: true, url: true, kind: true, sortOrder: true, cloudflareImageId: true, metadata: true },
            });
            const byProperty = new Map<string, typeof media>();
            for (const m of media) byProperty.set(m.propertyId, [...(byProperty.get(m.propertyId) ?? []), m]);
            covers = Object.fromEntries(data.map((item) => {
                const images = getVisiblePropertyImageMedia(byProperty.get(item.id) ?? []);
                const first = images[0];
                return [item.id, { url: first?.url ?? null, cloudflareImageId: first?.cloudflareImageId ?? null, imageCount: images.length }];
            }));
        }
    } catch (e: any) {
        console.error('Failed to fetch properties:', e);
        error = 'The properties could not be loaded. Reload the page. If it keeps happening, try again later.';

        // Handle 401 specifically?
        if (e.status === 401) {
            // Token might be expired. In a real app, we'd try to refresh here or redirect to re-auth.
            // For now, show error.
            error = 'Your session has expired. Reload the page or sign in again.';
        }
    }

    // Fetch editing property if ID is present in URL
    let editingProperty = null;
    const propertyId = typeof searchParams.propertyId === 'string' ? searchParams.propertyId : undefined;

    if (propertyId) {
        if (propertyId === 'new') {
            editingProperty = { id: 'new' }; // Placeholder for new property
        } else {
            try {
                // We need to fetch the full property details, including media
                // We can use db directly since we are on the server
                editingProperty = await db.property.findFirst({
                    where: { id: propertyId, locationId: location.id },
                    include: {
                        media: true,
                        contactRoles: {
                            where: { contact: { locationId: location.id } },
                            include: {
                                contact: true
                            }
                        },
                        companyRoles: {
                            where: { company: { locationId: location.id } },
                            include: {
                                company: true
                            }
                        },
                        creator: true,
                        updater: true
                    },
                });
                if (editingProperty) {
                    editingProperty = filterPropertyRelationshipsToLocation(editingProperty, location.id);
                }
            } catch (e) {
                console.error('Failed to fetch editing property:', e);
            }
        }
    }

    const layout = searchParams.layout === 'list' ? 'list' : 'grid';
    const hasFilters = Boolean(
        q || (view && view !== 'inventory') || publicationStatus || status || goal || locationFilter || locations || areas || min_price || max_price
        || min_bedrooms || bedrooms || category || subtype || categories || types || features || condition || source || filterBy || ownerId?.trim() || reference?.trim()
    );
    const shown = total === 0 ? 'No properties shown' : `${total} ${total === 1 ? 'property' : 'properties'}${hasFilters ? ' match' : ''}`;

    return (
        <FormPage width="page">
            <header className="fm-page-head">
                <div style={{ display: 'grid', gap: '0.25rem' }}>
                    <h1 className="fm-title fm-title--compact">Properties</h1>
                    <p className="fm-meta">{error ? 'Could not load the list' : shown}</p>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }} aria-label="Property actions" role="group">
                    {canConfigureProperties && <Link href="/settings/property-media?from=crm" className={formButtonClass({ variant: 'ghost' })}>Property settings</Link>}
                    <Link href="/admin/properties/feed-inbox" className={formButtonClass({ variant: 'surface' })}>Feed inbox</Link>
                    <Link href="/admin/properties/import" className={formButtonClass({ variant: 'surface' })}>Import from a link</Link>
                    <Link href="/admin/properties?propertyId=new" className={formButtonClass({ variant: 'primary' })}>Add property</Link>
                </div>
            </header>

            <PropertyFilters layout={layout} owners={owners} />

            {error ? (
                <div className="fm-panel fm-panel--danger" role="alert">
                    <h2 className="fm-h3">Could not load properties</h2>
                    <p className="fm-body">{error}</p>
                    <div><Link href="/admin/properties" className={formButtonClass({ variant: 'surface', size: 'sm' })}>Try again</Link></div>
                </div>
            ) : (
                <Suspense fallback={<p className="fm-meta" role="status">Loading properties</p>}>
                    <PropertyTable
                        data={data}
                        total={total}
                        limit={limit}
                        skip={skip}
                        locationId={location.id}
                        layout={layout}
                        covers={covers}
                        timeZone={timeZone}
                        hasFilters={hasFilters}
                        precisionRemoveEnabled={precisionRemoveEnabled}
                        domain={location.domain}
                        editingProperty={editingProperty}
                        contactsData={contactsData}
                        developersData={developersData}
                        managementCompaniesData={managementCompaniesData}
                        projectsData={projectsData}
                        previewToken={previewToken}
                    />
                </Suspense>
            )}
        </FormPage>
    );
}
