'use client';

import { useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Bath, BedDouble, Building2, ChevronLeft, ChevronRight, ExternalLink, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Project } from '@prisma/client';
import { GHLProperty } from '@/lib/ghl/types';
import { FormButton, FormButtonLink, formButtonClass } from '@/components/form/button';
import { EmptyState } from '@/components/form/content';
import { FormDialog } from '@/components/form/overlays';
import { CloudflareImage } from '@/components/media/CloudflareImage';
import { StudioTime } from '@/app/(main)/studio/_components/studio-time';
import { deletePropertyAction } from '@/app/(main)/admin/properties/actions';
import {
    formatPropertyPrice, propertyGoalLabel, propertyPublicationLabel, propertyRoomsLabel,
    propertySourceLabel, propertyStatusLabel, propertyStatusTone,
} from '@/lib/properties/property-labels';
import { PropertyEditDialog } from './property-edit-dialog';

export interface PropertyCover { url: string | null; cloudflareImageId: string | null; imageCount: number }

interface PropertyTableProps {
    data: GHLProperty[];
    total: number;
    limit: number;
    skip: number;
    locationId: string;
    layout?: 'grid' | 'list';
    covers?: Record<string, PropertyCover>;
    timeZone?: string | null;
    hasFilters?: boolean;
    precisionRemoveEnabled?: boolean;
    editingProperty?: any;
    contactsData?: { id: string; name: string }[];
    developersData?: { id: string; name: string }[];
    managementCompaniesData?: { id: string; name: string }[];
    projectsData?: Project[];
    domain?: string | null;
    previewToken?: string;
}

function CoverImage({ cover, title, size }: { cover?: PropertyCover; title: string; size: 'card' | 'thumb' }) {
    const empty = <span className="fm-property-media-empty" aria-hidden="true"><Building2 className={size === 'card' ? 'h-8 w-8' : 'h-4 w-4'} /></span>;
    if (!cover || (!cover.cloudflareImageId && !cover.url)) return empty;
    if (cover.cloudflareImageId) {
        return <CloudflareImage imageId={cover.cloudflareImageId} variant="public" alt="" width={size === 'card' ? 480 : 96} height={size === 'card' ? 360 : 72} className="h-full w-full object-cover" />;
    }
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={cover.url!} alt="" loading="lazy" />;
}

function StatusTags({ item }: { item: GHLProperty }) {
    const { status, publication_status, source } = item.properties;
    const tone = propertyStatusTone(status);
    const published = (publication_status || 'PUBLISHED').toString().toUpperCase() === 'PUBLISHED';
    return (
        <>
            <span className={`fm-tag${tone === 'ok' ? ' fm-tag--ok' : tone === 'warn' ? ' fm-tag--warn' : ''}`}>{propertyStatusLabel(status)}</span>
            {!published && <span className="fm-tag">{propertyPublicationLabel(publication_status)}</span>}
            {(source || '').toUpperCase() === 'FEED' && <span className="fm-tag">{propertySourceLabel(source)}</span>}
        </>
    );
}

export function PropertyTable({
    data, total, limit, skip, locationId, layout = 'grid', covers = {}, timeZone, hasFilters = false,
    precisionRemoveEnabled = false, editingProperty, contactsData, developersData, managementCompaniesData, projectsData,
    domain, previewToken,
}: PropertyTableProps) {
    const router = useRouter();
    const searchParams = useSearchParams();
    const [isPending, startTransition] = useTransition();
    const [toDelete, setToDelete] = useState<GHLProperty | null>(null);
    const [deleteError, setDeleteError] = useState<string | null>(null);
    const returnFocus = useRef<HTMLElement | null>(null);

    const propertyId = searchParams.get('propertyId');
    const isEditOpen = Boolean(propertyId && editingProperty);
    const editMissing = Boolean(propertyId && !editingProperty);

    const totalPages = Math.max(1, Math.ceil(total / limit));
    const currentPage = Math.floor(skip / limit) + 1;

    const go = (mutate: (params: URLSearchParams) => void) => {
        const params = new URLSearchParams(searchParams.toString());
        mutate(params);
        const qs = params.toString();
        router.push(qs ? `?${qs}` : '?');
    };
    const handlePageChange = (page: number) => go((p) => p.set('skip', String((page - 1) * limit)));
    const openEdit = (id: string) => go((p) => p.set('propertyId', id));
    const closeEdit = (open: boolean) => { if (!open) go((p) => p.delete('propertyId')); };

    const publicUrl = (item: GHLProperty) => {
        if (!domain) return null;
        const token = previewToken ? `?previewToken=${previewToken}` : '';
        return `http://${domain}/properties/${item.properties.property_reference}${token}`;
    };

    const confirmDelete = () => {
        if (!toDelete) return;
        const id = toDelete.id;
        setDeleteError(null);
        startTransition(async () => {
            try {
                await deletePropertyAction(id, locationId);
                toast.success('Property deleted');
                setToDelete(null);
                router.refresh();
            } catch (error) {
                console.error('Failed to delete property:', error);
                setDeleteError('The property was not deleted. Try again. If it keeps failing, reload the page.');
            }
        });
    };

    const openDelete = (item: GHLProperty, trigger: HTMLElement | null) => {
        returnFocus.current = trigger;
        setDeleteError(null);
        setToDelete(item);
    };

    const rowActions = (item: GHLProperty) => {
        const url = publicUrl(item);
        const name = item.properties.title;
        return (
            <>
                <FormButton variant="ghost" size="sm" onClick={() => openEdit(item.id)} icon={<Pencil className="h-4 w-4" aria-hidden="true" />} aria-label={`Edit ${name}`}>Edit</FormButton>
                {url && (
                    <FormButtonLink variant="ghost" size="sm" href={url} target="_blank" rel="noopener noreferrer" icon={<ExternalLink className="h-4 w-4" aria-hidden="true" />}>
                        Website<span className="fm-sr"> for {name} (opens in a new tab)</span>
                    </FormButtonLink>
                )}
                <FormButton variant="ghost" size="sm" onClick={(e) => openDelete(item, e.currentTarget)} icon={<Trash2 className="h-4 w-4" aria-hidden="true" />} aria-label={`Delete ${name}`}>Delete</FormButton>
            </>
        );
    };

    const renderCard = (item: GHLProperty) => {
        const p = item.properties;
        const cover = covers[item.id];
        const rooms = propertyRoomsLabel(p.bedrooms, p.bathrooms);
        const place = [p.location_area, p.location].filter(Boolean).join(', ');
        const ref = p.reference_number || p.property_reference;
        return (
            <article key={item.id} className="fm-property-card">
                <div className="fm-property-media">
                    <CoverImage cover={cover} title={p.title} size="card" />
                    <div className="fm-property-tags"><StatusTags item={item} /></div>
                </div>
                <div className="fm-property-body">
                    <span className="fm-property-price">{formatPropertyPrice(p.price, p.currency, p.goal)}</span>
                    <h3 className="fm-property-title"><Link href={`/admin/properties/${item.id}/view`}>{p.title || 'Untitled property'}</Link></h3>
                    <p className="fm-meta">{[place, propertyGoalLabel(p.goal)].filter(Boolean).join(' · ') || 'No location set'}</p>
                    <p className="fm-meta flex flex-wrap items-center gap-x-3">
                        {rooms ? (
                            <span className="inline-flex items-center gap-1">
                                <BedDouble className="h-3.5 w-3.5" aria-hidden="true" />{p.bedrooms ? `${p.bedrooms} ${p.bedrooms === 1 ? 'bed' : 'beds'}` : ''}
                                {p.bathrooms ? <><Bath className="ml-2 h-3.5 w-3.5" aria-hidden="true" />{`${p.bathrooms} ${p.bathrooms === 1 ? 'bath' : 'baths'}`}</> : null}
                                <span className="fm-sr">{rooms}</span>
                            </span>
                        ) : <span>Rooms not set</span>}
                        {ref ? <span>Ref {ref}</span> : null}
                    </p>
                </div>
                <div className="fm-property-actions">{rowActions(item)}</div>
            </article>
        );
    };

    const emptyState = (
        <EmptyState
            title={hasFilters ? 'No properties match these filters' : 'No properties yet'}
            action={hasFilters
                ? <Link href="/admin/properties" className={formButtonClass({ variant: "surface" })}>Clear filters</Link>
                : <Link href="/admin/properties?propertyId=new" className={formButtonClass({ variant: "primary" })}>Add property</Link>}
        >
            {hasFilters
                ? 'Change or clear the search and filters to see more properties.'
                : 'Add a property by hand, import one from a link, or connect an XML feed. Listings from a feed wait in the Feed inbox until you review them.'}
        </EmptyState>
    );

    return (
        <>
            {editMissing && (
                <div className="fm-panel fm-panel--danger" role="alert">
                    <p className="fm-body">That property could not be found. It may have been deleted, or it belongs to another Location.</p>
                    <div><FormButton size="sm" variant="surface" onClick={() => closeEdit(false)}>Close</FormButton></div>
                </div>
            )}

            {data.length === 0 ? emptyState : (
                <div className="grid gap-4" aria-busy={isPending || undefined}>
                    {layout === 'list' ? (
                        <>
                            <div className="fm-table-wrap fm-table-wrap--cards">
                                <table className="fm-table min-w-[860px]">
                                    <caption className="fm-sr">Property inventory for the active Location</caption>
                                    <thead>
                                        <tr>
                                            <th scope="col">Property</th>
                                            <th scope="col">Status</th>
                                            <th scope="col">Place</th>
                                            <th scope="col">Price</th>
                                            <th scope="col">Rooms</th>
                                            <th scope="col">Updated</th>
                                            <th scope="col"><span className="fm-sr">Actions</span></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {data.map((item) => {
                                            const p = item.properties;
                                            return (
                                                <tr key={item.id}>
                                                    <td>
                                                        <div className="flex items-center gap-3">
                                                            <span className="fm-thumb"><CoverImage cover={covers[item.id]} title={p.title} size="thumb" /></span>
                                                            <div className="min-w-0">
                                                                <Link href={`/admin/properties/${item.id}/view`} className="fm-link-strong">{p.title || 'Untitled property'}</Link>
                                                                <div className="fm-meta">{p.reference_number || p.property_reference} · {propertyGoalLabel(p.goal)}</div>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td><div className="flex flex-wrap gap-1"><StatusTags item={item} /></div></td>
                                                    <td>{[p.location_area, p.location].filter(Boolean).join(', ') || <span className="fm-meta">Not set</span>}</td>
                                                    <td className="whitespace-nowrap">{formatPropertyPrice(p.price, p.currency, p.goal)}</td>
                                                    <td className="whitespace-nowrap">{propertyRoomsLabel(p.bedrooms, p.bathrooms) || <span className="fm-meta">Not set</span>}</td>
                                                    <td className="whitespace-nowrap"><StudioTime value={item.dateUpdated} timeZone={timeZone} style="date" /></td>
                                                    <td><div className="flex justify-end gap-1">{rowActions(item)}</div></td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                            <div className="fm-phone-cards"><div className="fm-property-grid">{data.map(renderCard)}</div></div>
                        </>
                    ) : (
                        <div className="fm-property-grid">{data.map(renderCard)}</div>
                    )}

                    {totalPages > 1 && (
                        <nav className="fm-split" aria-label="Property pages">
                            <p className="fm-meta">Showing {skip + 1} to {Math.min(skip + limit, total)} of {total}</p>
                            <div className="flex flex-wrap items-center gap-2">
                                <FormButton variant="surface" size="sm" onClick={() => handlePageChange(currentPage - 1)} disabled={currentPage <= 1} icon={<ChevronLeft className="h-4 w-4" aria-hidden="true" />}>Previous</FormButton>
                                <span className="fm-meta" aria-current="page">Page {currentPage} of {totalPages}</span>
                                <FormButton variant="surface" size="sm" onClick={() => handlePageChange(currentPage + 1)} disabled={currentPage >= totalPages}>Next<ChevronRight className="h-4 w-4" aria-hidden="true" /></FormButton>
                            </div>
                        </nav>
                    )}
                </div>
            )}

            <PropertyEditDialog
                isOpen={isEditOpen}
                onOpenChange={closeEdit}
                property={editingProperty}
                locationId={locationId}
                precisionRemoveEnabled={precisionRemoveEnabled}
                contactsData={contactsData}
                developersData={developersData}
                managementCompaniesData={managementCompaniesData}
                projectsData={projectsData}
                onSuccess={(savedProperty: any) => {
                    if (savedProperty?.id) router.push(`/admin/properties/${savedProperty.id}/view`);
                    else closeEdit(false);
                }}
            />

            <FormDialog
                open={Boolean(toDelete)}
                onOpenChange={(open) => { if (!open) setToDelete(null); }}
                title="Delete this property?"
                description={toDelete ? `${toDelete.properties.title || 'This property'} will be deleted for good.` : undefined}
                onCloseAutoFocus={(event) => { if (returnFocus.current) { event.preventDefault(); returnFocus.current.focus(); } }}
                actions={
                    <>
                        <FormButton variant="surface" onClick={() => setToDelete(null)}>Keep property</FormButton>
                        <FormButton variant="danger" loading={isPending} onClick={confirmDelete}>Delete property</FormButton>
                    </>
                }
            >
                <p className="fm-body">
                    This removes the property, its photos, its links to contacts and companies, its viewings, and the viewing sessions that start from it. The contacts and companies are not deleted. You cannot undo this.
                </p>
                {deleteError && <p className="fm-panel fm-panel--danger" role="alert">{deleteError}</p>}
            </FormDialog>
        </>
    );
}
