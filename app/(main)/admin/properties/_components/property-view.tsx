"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Building2, ExternalLink, Pencil } from "lucide-react";
import { Crumbs } from "@/components/form/content";
import { FormButton, FormButtonLink } from "@/components/form/button";
import { CloudflareImage } from "@/components/media/CloudflareImage";
import { StudioTime } from "@/app/(main)/studio/_components/studio-time";
import { PROPERTY_TYPES } from "@/lib/properties/constants";
import { PROPERTY_CONDITIONS, PROPERTY_SOURCES, FEATURE_CATEGORIES } from "@/lib/properties/filter-constants";
import { PROPERTY_LOCATIONS } from "@/lib/properties/locations";
import {
    formatPropertyPrice, propertyGoalLabel, propertyPublicationLabel, propertyRoomsLabel,
    propertyStatusLabel, propertyStatusTone,
} from "@/lib/properties/property-labels";

/** One label and value. Renders nothing when there is no value, so empty rows never show. */
function Row({ label, value, wide }: { label: string; value: ReactNode; wide?: boolean }) {
    if (value === null || value === undefined || value === "" || value === false) return null;
    return (
        <div className="fm-kv" style={wide ? { gridColumn: "1 / -1" } : undefined}>
            <dt>{label}</dt>
            <dd>{value}</dd>
        </div>
    );
}

function Section({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
    return (
        <section className="fm-panel" style={{ gap: "0.9rem", padding: "1.25rem" }} aria-label={title}>
            <h2 className="fm-h3">{title}</h2>
            {hint && <p className="fm-meta">{hint}</p>}
            {children}
        </section>
    );
}

import { useState } from "react";
import { PropertyEditDialog } from "@/components/properties/property-edit-dialog";
import { getVisiblePropertyImageMedia } from "@/lib/properties/property-media-ai";
import { PropertyAiUsageBadge } from "./property-ai-usage-badge";
import { PropertyPrintDesignerDialog } from "./property-print-designer-dialog";

interface PropertyViewProps {
    property: any;
    domain?: string | null;
    locationId: string;
    precisionRemoveEnabled?: boolean;
    contactsData?: { id: string; name: string }[];
    developersData?: { id: string; name: string }[];
    managementCompaniesData?: { id: string; name: string }[];
    projectsData?: any[];
    previewToken?: string;
    printBranding?: any;
    timeZone?: string | null;
    /** Extra header actions rendered by the server page (for example Start Live Assist). */
    extraActions?: ReactNode;
}

export default function PropertyView({
    property,
    domain,
    locationId,
    precisionRemoveEnabled = false,
    contactsData,
    developersData,
    managementCompaniesData,
    projectsData,
    previewToken,
    printBranding,
    timeZone,
    extraActions,
}: PropertyViewProps) {
    const [isEditOpen, setIsEditOpen] = useState(false);

    if (!property) return <p className="fm-body" role="status">No property data available.</p>;

    const categoryLabel = PROPERTY_TYPES.find(c => c.category_key === property.category)?.category_label || property.category;
    const typeLabel = PROPERTY_TYPES.find(c => c.category_key === property.category)?.subtypes.find(s => s.subtype_key === property.type)?.subtype_label || property.type;
    const conditionLabel = PROPERTY_CONDITIONS.find(c => c.key === property.condition)?.label || property.condition;
    const sourceLabel = PROPERTY_SOURCES.find(s => s.key === property.source)?.label || property.source;
    const districtLabel = PROPERTY_LOCATIONS.find(d => d.district_key === property.propertyLocation)?.district_label || property.propertyLocation;
    const areaLabel = PROPERTY_LOCATIONS.find(d => d.district_key === property.propertyLocation)?.locations.find(l => l.key === property.propertyArea)?.label || property.propertyArea;

    const images = getVisiblePropertyImageMedia(property.media || []);
    const videos = property.media?.filter((m: any) => m.kind === "VIDEO") || [];
    const publicUrl = domain ? `http://${domain}/properties/${property.slug}${previewToken ? `?previewToken=${previewToken}` : ""}` : null;
    const tone = propertyStatusTone(property.status);
    const rooms = propertyRoomsLabel(property.bedrooms, property.bathrooms);
    const place = [areaLabel, districtLabel].filter(Boolean).join(", ");
    const size = (value: number | null | undefined) => (value ? `${value} m²` : null);
    const hasStakeholders = (property.contactRoles?.length ?? 0) > 0 || (property.companyRoles?.length ?? 0) > 0;
    const photoNode = (img: any, index: number, sizePx: number, className: string) => (
        img.cloudflareImageId ? (
            <CloudflareImage imageId={img.cloudflareImageId} variant="public" className={className} width={sizePx} height={Math.round(sizePx * 0.75)} alt={`Photo ${index + 1} of ${property.title}`} />
        ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={img.url} alt={`Photo ${index + 1} of ${property.title}`} loading="lazy" className={className} />
        )
    );

    return (
        <>
            <Crumbs items={[{ label: "Properties", href: "/admin/properties" }, { label: property.title || "Property" }]} />

            <header className="fm-page-head" style={{ alignItems: "flex-start" }}>
                <div style={{ display: "grid", gap: "0.5rem", minWidth: 0 }}>
                    <h1 className="fm-title fm-title--compact">{property.title || "Untitled property"}</h1>
                    <p className="fm-lead" style={{ margin: 0 }}>{formatPropertyPrice(property.price, property.currency, property.goal)}</p>
                    <div className="flex flex-wrap gap-1.5">
                        <span className={`fm-tag${tone === "ok" ? " fm-tag--ok" : tone === "warn" ? " fm-tag--warn" : ""}`}>{propertyStatusLabel(property.status)}</span>
                        <span className="fm-tag">{propertyPublicationLabel(property.publicationStatus)}</span>
                        <span className="fm-tag">{propertyGoalLabel(property.goal)}</span>
                        {place && <span className="fm-tag">{place}</span>}
                        {rooms && <span className="fm-tag">{rooms}</span>}
                    </div>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                    {extraActions}
                    <PropertyPrintDesignerDialog
                        propertyId={property.id}
                        locationId={locationId}
                        propertyTitle={property.title}
                        property={property}
                        media={property.media || []}
                        initialDrafts={property.printDrafts || []}
                        printBranding={printBranding}
                    />
                    {publicUrl && (
                        <FormButtonLink variant="surface" href={publicUrl} target="_blank" rel="noopener noreferrer" icon={<ExternalLink className="h-4 w-4" aria-hidden="true" />}>
                            View on website<span className="fm-sr"> (opens in a new tab)</span>
                        </FormButtonLink>
                    )}
                    <FormButton variant="primary" onClick={() => setIsEditOpen(true)} icon={<Pencil className="h-4 w-4" aria-hidden="true" />}>Edit property</FormButton>
                </div>
            </header>

            <PropertyEditDialog
                isOpen={isEditOpen}
                onOpenChange={setIsEditOpen}
                property={property}
                locationId={locationId}
                precisionRemoveEnabled={precisionRemoveEnabled}
                contactsData={contactsData}
                developersData={developersData}
                managementCompaniesData={managementCompaniesData}
                projectsData={projectsData}
            />

            <PropertyAiUsageBadge propertyId={property.id} />

            {/* Photos lead the page: the first photo is large, the rest follow. */}
            {images.length > 0 ? (
                <section aria-label={`Photos (${images.length})`} className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 14rem), 1fr))" }}>
                    {images.map((img: any, idx: number) => (
                        <div key={img.id || idx} className="overflow-hidden" style={{ borderRadius: "var(--form-radius-block)", background: "var(--form-tile-blue)", aspectRatio: "4 / 3", ...(idx === 0 ? { gridColumn: "span 2", gridRow: "span 2", aspectRatio: "auto" } : {}) }}>
                            {photoNode(img, idx, idx === 0 ? 960 : 360, "h-full w-full object-cover")}
                        </div>
                    ))}
                </section>
            ) : (
                <div className="fm-panel" style={{ justifyItems: "start" }}>
                    <Building2 className="h-6 w-6" aria-hidden="true" />
                    <p className="fm-body">This property has no photos yet. Choose Edit property to add some.</p>
                </div>
            )}

            <div className="grid gap-4">
                <Section title="Details">
                    <dl className="fm-kv-grid">
                        <Row label="Reference" value={property.reference || property.slug} />
                        <Row label="Category" value={categoryLabel} />
                        <Row label="Type" value={typeLabel} />
                        <Row label="Condition" value={conditionLabel} />
                        <Row label="Where it came from" value={sourceLabel} />
                        <Row label="Featured" value={property.featured ? "Yes" : null} />
                        <Row label="Order on the website" value={property.sortOrder ? String(property.sortOrder) : null} />
                    </dl>
                </Section>

                {property.description && (
                    <Section title="Description">
                        <div className="fm-prose" style={{ whiteSpace: "normal" }} dangerouslySetInnerHTML={{ __html: property.description }} />
                    </Section>
                )}

                <Section title="Price">
                    <dl className="fm-kv-grid">
                        <Row label="Price" value={formatPropertyPrice(property.price, property.currency, property.goal)} />
                        <Row label="Rental period" value={property.rentalPeriod && property.rentalPeriod !== "n/a" ? property.rentalPeriod : null} />
                        <Row label="Communal fees" value={property.communalFees ? `${property.communalFees} a month` : null} />
                        <Row label="Deposit" value={property.deposit} />
                        <Row label="Deposit amount" value={property.depositValue ? property.depositValue.toLocaleString("en-GB") : null} />
                        <Row label="Fees in the price" value={property.priceIncludesCommunalFees ? "Included in the price" : null} />
                        <Row label="Bills" value={property.billsTransferable ? "Transferable" : null} />
                    </dl>
                </Section>

                <Section title="Location">
                    <dl className="fm-kv-grid">
                        <Row label="Address" value={[property.addressLine1, property.addressLine2].filter(Boolean).join(", ")} wide />
                        <Row label="City" value={property.city} />
                        <Row label="Postal code" value={property.postalCode} />
                        <Row label="District" value={districtLabel} />
                        <Row label="Area or village" value={areaLabel} />
                        <Row label="Country" value={property.country} />
                        <Row label="Coordinates" value={property.latitude && property.longitude ? `${property.latitude}, ${property.longitude}` : null} />
                    </dl>
                </Section>

                <Section title="Size and rooms">
                    <dl className="fm-kv-grid">
                        <Row label="Bedrooms" value={property.bedrooms} />
                        <Row label="Bathrooms" value={property.bathrooms} />
                        <Row label="Total covered area" value={size(property.areaSqm)} />
                        <Row label="Internal covered area" value={size(property.coveredAreaSqm)} />
                        <Row label="Covered veranda" value={size(property.coveredVerandaSqm)} />
                        <Row label="Uncovered veranda" value={size(property.uncoveredVerandaSqm)} />
                        <Row label="Basement" value={size(property.basementSqm)} />
                        <Row label="Plot" value={size(property.plotAreaSqm)} />
                        <Row label="Year built" value={property.buildYear} />
                        <Row label="Floor" value={property.floor} />
                    </dl>
                </Section>

                {property.features && property.features.length > 0 && (
                    <Section title="Features">
                        <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 16rem), 1fr))" }}>
                            {FEATURE_CATEGORIES.map((category) => {
                                const active = category.items.filter(f => property.features.includes(f.key));
                                if (active.length === 0) return null;
                                return (
                                    <div key={category.label} className="grid gap-1.5 content-start">
                                        <h3 className="fm-eyebrow">{category.label}</h3>
                                        <div className="flex flex-wrap gap-1.5">
                                            {active.map(f => <span key={f.key} className="fm-tag">{f.label}</span>)}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </Section>
                )}

                {videos.length > 0 && (
                    <Section title={`Videos (${videos.length})`}>
                        <ul className="grid gap-1">
                            {videos.map((vid: any, idx: number) => (
                                <li key={vid.id || idx}>
                                    <a href={vid.url} target="_blank" rel="noopener noreferrer" className="fm-link break-all">{vid.title || vid.url}<span className="fm-sr"> (opens in a new tab)</span></a>
                                </li>
                            ))}
                        </ul>
                    </Section>
                )}

                {hasStakeholders && (
                    <Section title="People and companies">
                        <dl className="fm-kv-grid">
                            {property.contactRoles?.map((role: any) => (
                                <Row key={role.id} label={`${role.role} (contact)`} value={<Link href={`/admin/contacts/${role.contact.id}/view`} className="fm-link">{role.contact.name || "Unnamed contact"}</Link>} />
                            ))}
                            {property.companyRoles?.map((role: any) => (
                                <Row key={role.id} label={`${role.role} (company)`} value={<Link href={`/admin/companies/${role.company.id}/view`} className="fm-link">{role.company.name || "Unnamed company"}</Link>} />
                            ))}
                        </dl>
                    </Section>
                )}

                <details className="fm-panel fm-details" style={{ padding: "1rem 1.25rem" }}>
                    <summary>Website and record details</summary>
                    <dl className="fm-kv-grid" style={{ marginTop: "0.9rem" }}>
                        <Row label="Web address ending" value={property.slug} />
                        <Row label="Customer public link" value={property.externalPublicUrl ? <a href={property.externalPublicUrl} target="_blank" rel="noopener noreferrer" className="fm-link break-all">{property.externalPublicUrl}<span className="fm-sr"> (opens in a new tab)</span></a> : null} wide />
                        <Row label="Old CRM property ID" value={property.legacyCrmPropertyId} />
                        <Row label="Search title" value={property.metaTitle} wide />
                        <Row label="Search keywords" value={property.metaKeywords} wide />
                        <Row label="Search description" value={property.metaDescription} wide />
                        <Row label="Created by" value={property.creator?.name} />
                        <Row label="Created" value={property.createdAt ? <StudioTime value={property.createdAt} timeZone={timeZone} /> : null} />
                        <Row label="Updated by" value={property.updater?.name} />
                        <Row label="Updated" value={property.updatedAt ? <StudioTime value={property.updatedAt} timeZone={timeZone} /> : null} />
                    </dl>
                </details>
            </div>
        </>
    );
}
