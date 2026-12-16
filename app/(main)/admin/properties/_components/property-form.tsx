"use client";

import { Project } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { pushToOldCrm } from "../actions";
import { useEffect, useMemo, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { PROPERTY_TYPES } from "@/lib/properties/constants";
import { PROPERTY_LOCATIONS } from "@/lib/properties/locations";
import { PROPERTY_CONDITIONS, FEATURE_CATEGORIES, PROPERTY_SOURCES } from "@/lib/properties/filter-constants";
import { MediaUploader } from "@/components/ui/media-uploader";
import { ChevronRight, Grip, Lock, X, Plus, Minus, Pencil, Sparkles, ZoomIn, ZoomOut } from "lucide-react";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { SearchableSelect } from "../../contacts/_components/searchable-select";
import { MultiPropertySelect } from "../../contacts/_components/multi-property-select";
// Fetch helpers removed as data is passed via props
import { AddCompanyDialog } from "./add-company-dialog";
import { ContactDialog } from "./contact-dialog";
import { ProjectDialog } from "../../projects/_components/project-dialog";

import { CloudflareImageUploader } from "@/components/media/CloudflareImageUploader";
import { CloudflareImage } from "@/components/media/CloudflareImage";

import {
    DndContext,
    closestCenter,
    KeyboardSensor,
    PointerSensor,
    useSensor,
    useSensors,
    DragEndEvent
} from '@dnd-kit/core';
import {
    SortableContext,
    sortableKeyboardCoordinates,
    useSortable,
    rectSortingStrategy,
} from '@dnd-kit/sortable';
import { toast } from "sonner";
import { CSS } from '@dnd-kit/utilities';
import { PropertyImageEnhanceDialog } from "./property-image-enhance-dialog";
import { PropertyImageViewer } from "./property-image-viewer";
import { PropertyImageAiTags } from "./property-image-ai-tags";
import type {
    PropertyImagePromptProfile,
    PropertyImagePromptProfileUpsert,
} from "@/lib/ai/property-image-enhancement-types";
import {
    mergePropertyImagePromptProfiles,
    normalizePropertyImagePromptProfile,
} from "@/lib/ai/property-image-prompt-profiles";
import {
    applyAiGeneratedImage,
    canRevertAiGeneratedImage,
    getPropertyMediaIdentity,
    resolvePropertyImageOverlayState,
    getVisiblePropertyImageMedia,
    removePropertyImageByIdentity,
    reorderVisiblePropertyImagesByIdentity,
    revertAiGeneratedReplacement,
} from "@/lib/properties/property-media-ai";
import { PropertyAiUsageBadge } from "./property-ai-usage-badge";
import { PropertyTranslationPanel } from "./property-translation-panel";
import { cn } from "@/lib/utils";
import { FormButton, formTabsListClass, formTabTriggerClass } from "@/components/form";

interface SortableImageProps {
    id: string;
    children: React.ReactNode;
    onRemove: () => void;
    onOpen?: () => void;
    removeLabel?: string;
    reorderEnabled?: boolean;
}

function SortableImage({
    id,
    children,
    onRemove,
    onOpen,
    removeLabel = "Remove image",
    reorderEnabled = false,
}: SortableImageProps) {
    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
        isDragging
    } = useSortable({ id, disabled: !reorderEnabled });

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
        zIndex: isDragging ? 50 : 'auto',
        opacity: isDragging ? 0.5 : 1,
    };

    return (
        <div
            ref={setNodeRef}
            style={style}
            {...(reorderEnabled ? attributes : {})}
            {...(reorderEnabled ? listeners : {})}
            className={cn(
                "relative group aspect-square overflow-hidden rounded-lg bg-form-soft",
                reorderEnabled ? "touch-none cursor-grab active:cursor-grabbing" : "touch-pan-y"
            )}
            onClick={(event) => {
                if (!onOpen || isDragging) return;
                const target = event.target as HTMLElement | null;
                if (target?.closest('[data-image-action="true"]')) return;
                onOpen();
            }}
        >
            {children}
            <button
                type="button"
                data-image-action="true"
                onClick={(e) => {
                    e.stopPropagation(); // Prevent affecting drag
                    onRemove();
                }}
                onPointerDown={(e) => e.stopPropagation()} // Prevent drag initiation on button
                className="absolute right-2 top-2 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full bg-form-danger text-white shadow-sm transition hover:opacity-90 sm:h-8 sm:w-8 sm:opacity-0 sm:group-hover:opacity-100"
                aria-label={removeLabel}
            >
                <X className="h-4 w-4" />
            </button>
            {!reorderEnabled ? (
                <div className="pointer-events-none absolute bottom-2 right-2 z-10 hidden rounded-full bg-black/60 px-2 py-1 text-xs font-medium text-white sm:block">
                    Locked
                </div>
            ) : null}
        </div>
    );
}

export default function PropertyForm({
    property: initialProperty,
    locationId,
    precisionRemoveEnabled = false,
    navigateOnSuccess = false,
    onSuccess,
    accountHash,
    contactsData,
    developersData,
    managementCompaniesData,
    projectsData
}: {
    property?: any,
    locationId: string,
    precisionRemoveEnabled?: boolean,
    navigateOnSuccess?: boolean,
    onSuccess?: (savedProperty?: any) => void,
    accountHash?: string;
    // New props for dropdown data
    contactsData?: { id: string; name: string; email?: string | null; phone?: string | null; message?: string | null }[];
    developersData?: { id: string; name: string }[];
    managementCompaniesData?: { id: string; name: string }[];
    projectsData?: Project[];
}) {
    const [pulledData, setPulledData] = useState<any>(null);
    const property = pulledData || initialProperty;
    // Key to force re-mounting of uncontrolled components when data changes
    const [formVersion, setFormVersion] = useState(0);
    const [activeLanguage, setActiveLanguage] = useState("en");

    const [isSubmitting, setIsSubmitting] = useState(false);
    const [selectedCategory, setSelectedCategory] = useState<string>(property?.category || "");
    const [selectedType, setSelectedType] = useState<string>(property?.type || "");
    const [selectedDistrict, setSelectedDistrict] = useState<string>(property?.propertyLocation || "");
    const [selectedArea, setSelectedArea] = useState<string>(property?.propertyArea || "");
    const [description, setDescription] = useState<string>(property?.description || "");

    // Role Selection State - Initialize from props
    // We map 'name' to ensure it exists, though the props type says it does.
    // Role Selection State - Initialize from props
    // We map 'name' to ensure it exists, though the props type says it does.
    const [contacts, setContacts] = useState<{ id: string; name: string; email?: string | null; phone?: string | null; message?: string | null }[]>(contactsData || []);
    const [developers, setDevelopers] = useState<{ id: string; name: string }[]>(developersData || []);
    const [managementCompanies, setManagementCompanies] = useState<{ id: string; name: string }[]>(managementCompaniesData || []);
    const [projects, setProjects] = useState<Project[]>(projectsData || []);

    const [selectedOwnerId, setSelectedOwnerId] = useState<string>(
        property?.contactRoles?.find((r: any) => r.role.toLowerCase() === 'owner')?.contact?.id || ""
    );
    const [selectedOwnerCompanyId, setSelectedOwnerCompanyId] = useState<string>(
        property?.companyRoles?.find((r: any) => r.role.toLowerCase() === 'owner')?.company?.id || ""
    );
    const [selectedDeveloperId, setSelectedDeveloperId] = useState<string>(
        property?.companyRoles?.find((r: any) => r.role.toLowerCase() === 'developer')?.company?.id || ""
    );
    const [selectedAgentId, setSelectedAgentId] = useState<string>(
        property?.contactRoles?.find((r: any) => r.role.toLowerCase() === 'agent')?.contact?.id || ""
    );
    const [selectedMaintenanceIds, setSelectedMaintenanceIds] = useState<string[]>(
        property?.contactRoles?.filter((r: any) => r.role.toLowerCase() === 'maintenance')
            .map((r: any) => r.contact?.id)
            .filter(Boolean) || []
    );
    const [selectedManagementCompanyId, setSelectedManagementCompanyId] = useState<string>(
        property?.companyRoles?.find((r: any) => r.role.toLowerCase() === 'management company')?.company?.id || ""
    );
    const [selectedProjectId, setSelectedProjectId] = useState<string>(property?.projectId || "");
    const canCreateMaintenanceContact = !!property?.id;

    // Import Metadata State
    const [originalCreatorName, setOriginalCreatorName] = useState<string>(property?.originalCreatorName || "");
    const [originalCreatorEmail, setOriginalCreatorEmail] = useState<string>(property?.originalCreatorEmail || "");
    const [originalCreatedAt, setOriginalCreatedAt] = useState<string>(property?.originalCreatedAt || "");
    const [originalUpdatedAt, setOriginalUpdatedAt] = useState<string>(property?.originalUpdatedAt || "");

    // useEffect fetching removed to prevent loop. Data is now passed as props.

    interface ImageItem {
        url: string;
        cloudflareImageId?: string | null;
        kind: string;
        sortOrder: number;
        metadata?: unknown;
    }

    // ... inside component
    // Media State
    const [images, setImages] = useState<ImageItem[]>(() => {
        if (property?.media) {
            return [...property.media]
                .sort((a: any, b: any) => (a.sortOrder || 0) - (b.sortOrder || 0))
                .filter((m: any) => m.kind === 'IMAGE')
                .map((m: any) => ({
                    url: m.url,
                    cloudflareImageId: m.cloudflareImageId,
                    kind: 'IMAGE',
                    sortOrder: m.sortOrder || 0,
                    metadata: m.metadata,
                }));
        }
        // Fallback for legacy comma-separated string
        if (property?.mediaUrls) {
            return property.mediaUrls.split(',').map((s: string, i: number) => ({
                url: s.trim(),
                kind: 'IMAGE',
                sortOrder: i
                    })).filter((i: any) => i.url);
        }
        return [];
    });

    const [videoUrls, setVideoUrls] = useState<string[]>(
        property?.media?.filter((m: any) => m.kind === 'VIDEO').map((m: any) => m.url) ||
        (property?.videoUrls ? property.videoUrls.split('\n').map((s: string) => s.trim()).filter(Boolean) : [])
    );
    const [documentUrls, setDocumentUrls] = useState<string[]>(
        property?.media?.filter((m: any) => m.kind === 'DOCUMENT').map((m: any) => m.url) ||
        (property?.documentUrls ? property.documentUrls.split('\n').map((s: string) => s.trim()).filter(Boolean) : [])
    );
    const [enhanceDialogOpen, setEnhanceDialogOpen] = useState(false);
    const [enhanceImageIndex, setEnhanceImageIndex] = useState<number | null>(null);
    const [stagedPromptProfileUpserts, setStagedPromptProfileUpserts] = useState<PropertyImagePromptProfileUpsert[]>([]);
    const [galleryColumns, setGalleryColumns] = useState(4);
    const [imageReorderEnabled, setImageReorderEnabled] = useState(false);
    const [imageViewerOpen, setImageViewerOpen] = useState(false);
    const [imageViewerIndex, setImageViewerIndex] = useState(0);
    const [persistentOriginalPreview, setPersistentOriginalPreview] = useState(false);
    const [holdOriginalPreview, setHoldOriginalPreview] = useState(false);

    const existingPromptProfiles = useMemo<PropertyImagePromptProfile[]>(() => {
        const sourceProfiles = Array.isArray(property?.imagePromptProfiles) ? property.imagePromptProfiles : [];
        return sourceProfiles
            .map((entry: unknown) => normalizePropertyImagePromptProfile(entry))
            .filter((entry: PropertyImagePromptProfile | null): entry is PropertyImagePromptProfile => Boolean(entry));
    }, [property?.imagePromptProfiles]);

    const effectivePromptProfiles = useMemo(() => (
        mergePropertyImagePromptProfiles({
            existingProfiles: existingPromptProfiles,
            stagedUpserts: stagedPromptProfileUpserts,
        })
    ), [existingPromptProfiles, stagedPromptProfileUpserts]);

    const persistedImageKeys = useMemo(() => {
        const keys = new Set<string>();
        const sourceMedia = Array.isArray(property?.media) ? property.media : [];
        sourceMedia
            .filter((m: any) => m?.kind === "IMAGE")
            .forEach((m: any) => {
                const key = String(m.cloudflareImageId || m.url || "").trim();
                if (key) keys.add(key);
            });
        return keys;
    }, [property?.media]);

    const visibleImages = useMemo(() => getVisiblePropertyImageMedia(images), [images]);
    const selectedEnhanceImage = enhanceImageIndex !== null ? visibleImages[enhanceImageIndex] || null : null;
    const selectedEnhanceImageIdentity = selectedEnhanceImage ? getPropertyMediaIdentity(selectedEnhanceImage) : "";
    const canRevertSelectedEnhanceImage = selectedEnhanceImage
        ? canRevertAiGeneratedImage(selectedEnhanceImage, images)
        : false;

    useEffect(() => {
        setStagedPromptProfileUpserts([]);
    }, [property?.id]);

    useEffect(() => {
        if (visibleImages.length === 0) {
            setImageViewerIndex(0);
            if (imageViewerOpen) setImageViewerOpen(false);
            return;
        }

        if (imageViewerIndex >= visibleImages.length) {
            setImageViewerIndex(visibleImages.length - 1);
        }
    }, [imageViewerIndex, imageViewerOpen, visibleImages.length]);

    useEffect(() => {
        if (!imageViewerOpen) {
            setPersistentOriginalPreview(false);
            setHoldOriginalPreview(false);
        }
    }, [imageViewerOpen]);

    useEffect(() => {
        if (visibleImages.length < 2 && imageReorderEnabled) {
            setImageReorderEnabled(false);
        }
    }, [imageReorderEnabled, visibleImages.length]);

    const sensors = useSensors(
        useSensor(PointerSensor, {
            activationConstraint: {
                distance: 8, // Require 8px movement before drag starts (prevents accidental clicks)
            },
        }),
        useSensor(KeyboardSensor, {
            coordinateGetter: sortableKeyboardCoordinates,
        })
    );

    function handleDragEnd(event: DragEndEvent) {
        const { active, over } = event;

        if (over && active.id !== over.id) {
            setImages((items) => {
                return reorderVisiblePropertyImagesByIdentity({
                    images: items,
                    activeIdentity: String(active.id || ""),
                    overIdentity: String(over.id || ""),
                });
            });
        }
    }

    const handleRemoveImage = (imageIdentity: string) => {
        setImages((prev) => removePropertyImageByIdentity(prev, imageIdentity));
    };

    const handleRevertAiImage = (imageIdentity: string) => {
        setImages((prev) => revertAiGeneratedReplacement(prev, imageIdentity));
    };

    const handleOpenImageViewer = (index: number) => {
        setImageViewerIndex(index);
        setPersistentOriginalPreview(false);
        setHoldOriginalPreview(false);
        setImageViewerOpen(true);
    };

    const handleRemoveMedia = (type: 'video' | 'document', index: number) => {
        if (type === 'video') {
            setVideoUrls(prev => prev.filter((_, i) => i !== index));
        } else {
            setDocumentUrls(prev => prev.filter((_, i) => i !== index));
        }
    };

    async function handleSubmit(formData: FormData) {
        setIsSubmitting(true);
        try {
            const response = await fetch("/api/admin/properties/upsert", {
                method: "POST",
                body: formData,
            });
            const result = await response.json().catch(() => ({
                success: false,
                error: `Save request failed (${response.status})`,
            }));

            if (result && result.success === false) {
                const message = result.error || "Unknown error";
                const duplicateMarker = "DUPLICATE_PROPERTY_REFERENCE::";
                if (message.includes(duplicateMarker)) {
                    try {
                        const payload = JSON.parse(message.slice(message.indexOf(duplicateMarker) + duplicateMarker.length));
                        toast.error(`Property with ref ${payload.reference} already exists`, {
                            description: "Open the existing property instead of saving a duplicate.",
                            duration: 10000,
                            action: payload.url ? {
                                label: "Open Property",
                                onClick: () => window.open(payload.url, "_blank"),
                            } : undefined,
                        });
                    } catch {
                        toast.error("Property already exists", { description: message, duration: 8000 });
                    }
                } else {
                    toast.error("Save Failed", {
                        description: message,
                        duration: 8000,
                    });
                }
                setIsSubmitting(false);
                return;
            }

            const redirectUrl = result?.redirectUrl || (
                navigateOnSuccess && result?.data?.id
                    ? `/admin/properties/${result.data.id}/view`
                    : null
            );
            if (redirectUrl) {
                window.location.assign(redirectUrl);
                return;
            }

            if (onSuccess) {
                onSuccess(result?.data);
            }
        } catch (error: any) {
            const isRedirect = error?.message === "NEXT_REDIRECT" || error?.digest?.startsWith("NEXT_REDIRECT");
            if (isRedirect) {
                throw error;
            }
            console.error("Failed to save property:", error);
            const message = error instanceof Error ? error.message : "Unknown error";
            const duplicateMarker = "DUPLICATE_PROPERTY_REFERENCE::";
            if (message.includes(duplicateMarker)) {
                try {
                    const payload = JSON.parse(message.slice(message.indexOf(duplicateMarker) + duplicateMarker.length));
                    toast.error(`Property with ref ${payload.reference} already exists`, {
                        description: "Open the existing property instead of saving a duplicate.",
                        duration: 10000,
                        action: payload.url ? {
                            label: "Open Property",
                            onClick: () => window.open(payload.url, "_blank"),
                        } : undefined,
                    });
                } catch {
                    toast.error("Property already exists", { description: message, duration: 8000 });
                }
            } else {
                toast.error("Save Failed", {
                    description: message,
                    duration: 8000,
                });
            }
        } finally {
            setIsSubmitting(false);
        }
    }

    const onFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
        const submitter = (e.nativeEvent as SubmitEvent).submitter;

        // Allow submission ONLY if the submitter is the Save Property button
        if (submitter?.id !== 'save-property-button') {
            e.preventDefault();
            console.warn('[FORM_SUBMIT_BLOCKED] Blocked submission from:', submitter);
            return;
        }

        e.preventDefault();
        console.log('[FORM_SUBMIT_ALLOWED] Submitting via Save Property button');
        void handleSubmit(new FormData(e.currentTarget));
    };

    const [isPushing, setIsPushing] = useState(false);

    // Dynamically import to avoid server-side issues if any, though server actions are fine.
    // actually we need to import { pushToOldCrm } from "../actions"; which is already imported above if we change the import.

    const handlePushToCrm = async (e: React.MouseEvent) => {
        e.preventDefault();
        if (!property?.id || property.id === 'new') {
            alert("Please save the property first.");
            return;
        }

        // Removed confirm dialog to prevent potential browser blocking/cancellation issues
        console.log("Client: Calling server action pushToOldCrm...");

        setIsPushing(true);
        try {
            // we need to import pushToOldCrm from actions
            const result = await pushToOldCrm(property.id);
            if (result.success) {
                alert("CRM Push Started: " + result.message);
            } else {
                alert("CRM Push Failed: " + result.error);
            }
        } catch (e: any) {
            alert("Error: " + e.message);
        } finally {
            setIsPushing(false);
        }
    };

    // --- PULL feature ---
    const [importId, setImportId] = useState("");
    const [isPulling, setIsPulling] = useState(false);

    const pullFromOldCrmApi = async (oldPropertyId: string) => {
        const response = await fetch("/api/admin/properties/pull-old-crm", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ oldPropertyId }),
        });

        if (!response.ok) {
            throw new Error(`Old CRM pull request failed (${response.status})`);
        }

        return response.json();
    };

    const handlePull = async (e: React.MouseEvent) => {
        e.preventDefault();
        if (!importId) return;

        setIsPulling(true);
        try {
            const res = await pullFromOldCrmApi(importId);
            if (!res.success) {
                // Check for "property not found" specific error
                const errorMsg = res.error || "Unknown error";
                if (errorMsg.includes("PROPERTY_NOT_FOUND::")) {
                    const cleanMsg = errorMsg.replace("PROPERTY_NOT_FOUND::", "");
                    // Extract URL if present
                    const urlMatch = cleanMsg.match(/Verify manually: (https?:\/\/[^\s]+)/);
                    const verifyUrl = urlMatch ? urlMatch[1] : null;
                    toast.error(`Property "${importId}" not found in old CRM`, {
                        description: verifyUrl
                            ? "The property ID doesn't exist. Click below to verify manually."
                            : "The property ID doesn't exist in the old CRM system.",
                        duration: 10000,
                        action: verifyUrl ? {
                            label: "Open in Old CRM",
                            onClick: () => window.open(verifyUrl, "_blank"),
                        } : undefined,
                    });
                } else {
                    toast.error("Pull Failed", { description: errorMsg, duration: 8000 });
                }
                return;
            }

            const data = res.data;
            console.log("Pulled Data:", data);
            console.log("Debug Creator:", {
                name: data.originalCreatorName,
                email: data.originalCreatorEmail,
                createdAt: data.originalCreatedAt,
                updatedAt: data.originalUpdatedAt
            });

            setPulledData(data);

            // Explicitly update controlled states for Category and Type
            if (data.category) setSelectedCategory(data.category);
            if (data.type) setSelectedType(data.type);
            if (data.description) setDescription(data.description);
            // Explicitly update Location states
            if (data.propertyLocation) setSelectedDistrict(data.propertyLocation);
            if (data.propertyArea) setSelectedArea(data.propertyArea);

            // Handle Images (Support both legacy array of strings and new array of objects)
            if (data.images && Array.isArray(data.images)) {
                const newImages = data.images.map((img: any, idx: number) => {
                    if (typeof img === 'string') {
                        // Legacy/Fallback
                        return {
                            url: img,
                            kind: 'IMAGE',
                            sortOrder: idx
                        };
                    } else {
                        // New Object Format
                        return {
                            url: img.url,
                            cloudflareImageId: img.cloudflareImageId,
                            kind: 'IMAGE',
                            sortOrder: img.sortOrder || idx
                        };
                    }
                });
                setImages(newImages);
            }

            if (data.ownerContactId) {
                // Optimistically update or add owner in contacts list
                setContacts(prev => {
                    const newContactData = {
                        id: data.ownerContactId,
                        name: data.ownerName,
                        email: data.ownerEmail,
                        phone: data.ownerMobile || data.ownerPhone,
                        message: `Imported from CRM. \nCompany: ${data.ownerCompany || ''}\nNotes: ${data.ownerNotes || ''}`
                    };

                    const exists = prev.some(c => c.id === data.ownerContactId);
                    if (exists) {
                        // Update existing contact with new details (preserving ID)
                        return prev.map(c => c.id === data.ownerContactId ? { ...c, ...newContactData } : c);
                    } else {
                        // Add new
                        return [...prev, newContactData].sort((a, b) => a.name.localeCompare(b.name));
                    }
                });
                setSelectedOwnerId(data.ownerContactId);
            }
            if (data.ownerCompanyId) {
                setSelectedOwnerCompanyId(data.ownerCompanyId);
            }

            if (data.projectId && data.project) {
                // Optimistically add/update project in list
                setProjects(prev => {
                    const exists = prev.some(p => p.id === data.projectId);
                    if (exists) {
                        return prev;
                    }
                    return [...prev, data.project].sort((a, b) => a.name.localeCompare(b.name));
                });
                setProjects(prev => {
                    const exists = prev.some(p => p.id === data.projectId);
                    if (exists) {
                        return prev;
                    }
                    return [...prev, data.project].sort((a, b) => a.name.localeCompare(b.name));
                });
                setSelectedProjectId(data.projectId);
            }

            // Set Import Metadata
            if (data.originalCreatorName) setOriginalCreatorName(data.originalCreatorName);
            // Email might not be scraped, but if it was (e.g. from existing user match?)
            if (data.originalCreatorEmail) setOriginalCreatorEmail(data.originalCreatorEmail);
            if (data.originalCreatedAt) setOriginalCreatedAt(data.originalCreatedAt);
            if (data.originalUpdatedAt) setOriginalUpdatedAt(data.originalUpdatedAt);

            setFormVersion(v => v + 1);

            if ((res as any).duplicateProperty) {
                const duplicate = (res as any).duplicateProperty;
                toast.warning(`Property with ref ${duplicate.reference || data.reference} already exists`, {
                    description: duplicate.title || "Open the existing property before saving a duplicate.",
                    duration: 10000,
                    action: duplicate.url ? {
                        label: "Open Property",
                        onClick: () => window.open(duplicate.url, "_blank"),
                    } : undefined,
                });
            } else if (res.warnings && res.warnings.length > 0) {
                toast.warning("Data Pulled with Warnings", {
                    description: (
                        <div className="flex flex-col gap-1">
                            <p>Property data pulled, but some issues occurred:</p>
                            <ul className="list-disc pl-4 text-xs">
                                {res.warnings.map((w: string, i: number) => (
                                    <li key={i}>{w}</li>
                                ))}
                            </ul>
                            <p className="mt-1">Please review images carefully.</p>
                        </div>
                    ),
                    duration: 8000
                });
            } else {
                toast.success("Data Pulled Successfully", {
                    description: "Property details and images have been imported. Please review before saving."
                });
            }

        } catch (e: any) {
            console.error(e);
            toast.error("Pull Failed", {
                description: e.message
            });
        } finally {
            setIsPulling(false);
        }
    };

    return (
        <form key={formVersion} onSubmit={onFormSubmit} className="h-full flex flex-col overflow-hidden">
            <input type="hidden" name="id" value={property?.id || "new"} />
            <input type="hidden" name="locationId" value={locationId} />

            {/* Import Block */}
            {(!property?.id || property.id === 'new') && (
                <details className="group border-b border-form-line px-3 py-2 sm:px-4">
                    <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm text-form-muted [&::-webkit-details-marker]:hidden">
                        <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" aria-hidden="true" />
                        Import from old CRM
                    </summary>
                    <div className="mt-2 flex flex-col gap-3 rounded-lg bg-form-soft p-3 sm:flex-row sm:items-center">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                            <Label htmlFor="importId" className="whitespace-nowrap">Old CRM ID</Label>
                            <Input
                                id="importId"
                                value={importId}
                                onChange={(e) => setImportId(e.target.value)}
                                placeholder="e.g. 2981"
                                className="w-32"
                            />
                        </div>
                        <Button
                            onClick={handlePull}
                            disabled={isPulling || !importId}
                            variant="secondary"
                            size="sm"
                        >
                            {isPulling ? "Pulling..." : "Pull data"}
                        </Button>
                        <p className="text-xs text-form-muted sm:ml-2">
                            Fetches details, pricing, and images. Review before saving.
                        </p>
                    </div>
                </details>
            )}

            {property?.id && property.id !== 'new' && (
                <div className="p-4 border-b">
                    <PropertyAiUsageBadge propertyId={property.id} />
                </div>
            )}

            <Tabs defaultValue="details" className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <div className="flex flex-col gap-2 px-0 pt-1 sm:px-1 lg:flex-row lg:items-center lg:justify-between">
                    <div className="-mx-3 overflow-x-auto px-3 pb-1 sm:-mx-1 sm:px-1">
                    <TabsList className={formTabsListClass}>
                        <TabsTrigger value="details" className={formTabTriggerClass}>Details</TabsTrigger>
                        <TabsTrigger value="pricing" className={formTabTriggerClass}>Pricing</TabsTrigger>
                        <TabsTrigger value="location" className={formTabTriggerClass}>Location</TabsTrigger>
                        <TabsTrigger value="specs" className={formTabTriggerClass}>Specs</TabsTrigger>
                        <TabsTrigger value="publish" className={formTabTriggerClass}>Publish</TabsTrigger>
                        <TabsTrigger value="media" className={formTabTriggerClass}>Media</TabsTrigger>
                        <TabsTrigger value="stakeholders" className={formTabTriggerClass}>Stakeholders</TabsTrigger>
                        <TabsTrigger value="notes" className={formTabTriggerClass}>Notes</TabsTrigger>
                    </TabsList>
                    </div>
                    
                    <div className="flex items-center gap-2 px-1 lg:mr-2">
                        <Label className="text-xs text-form-muted">Editing language</Label>
                        <Select value={activeLanguage} onValueChange={setActiveLanguage}>
                            <SelectTrigger className="h-9 w-[160px] bg-form-soft text-xs font-semibold border-form-line sm:h-8 sm:w-[140px]">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="en">🇬🇧 English</SelectItem>
                                <SelectItem value="el">🇬🇷 Greek (EL)</SelectItem>
                                <SelectItem value="ru">🇷🇺 Russian (RU)</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-0 sm:px-1">
                    <TabsContent value="details" className="space-y-4 py-4 data-[state=inactive]:hidden" forceMount={true}>
                        
                        {activeLanguage !== "en" && (
                            <div className="mb-6">
                                <PropertyTranslationPanel 
                                    propertyId={property?.id}
                                    locationId={locationId}
                                    language={activeLanguage}
                                    sourceTitle={property?.title || ""}
                                    sourceDescription={description || ""}
                                    sourceMetaTitle={property?.metaTitle || ""}
                                    sourceMetaDescription={property?.metaDescription || ""}
                                />
                            </div>
                        )}

                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            <div className={`space-y-2 col-span-2 ${activeLanguage !== 'en' ? 'hidden' : ''}`}>
                                <Label htmlFor="title">Property title</Label>
                                <Input id="title" name="title" defaultValue={property?.title} required />
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="reference">Reference no.</Label>
                                <Input id="reference" name="reference" defaultValue={property?.reference || ""} placeholder="e.g. REF-001" />
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="status">Status</Label>
                                <Select name="status" defaultValue={property?.status || "ACTIVE"}>
                                    <SelectTrigger id="status">
                                        <SelectValue placeholder="Select status" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="ACTIVE">Available</SelectItem>
                                        <SelectItem value="RESERVED">Under offer</SelectItem>
                                        <SelectItem value="SOLD">Sold</SelectItem>
                                        <SelectItem value="RENTED">Rented</SelectItem>
                                        <SelectItem value="WITHDRAWN">Withdrawn</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="goal">Goal</Label>
                                <Select name="goal" defaultValue={property?.goal || "SALE"}>
                                    <SelectTrigger id="goal">
                                        <SelectValue placeholder="Select goal" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="SALE">For sale</SelectItem>
                                        <SelectItem value="RENT">For rent</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="publicationStatus">Publication status</Label>
                                <Select name="publicationStatus" defaultValue={property?.publicationStatus || "PUBLISHED"}>
                                    <SelectTrigger id="publicationStatus">
                                        <SelectValue placeholder="Select status" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="PUBLISHED">On website</SelectItem>
                                        <SelectItem value="PENDING">Needs review</SelectItem>
                                        <SelectItem value="DRAFT">Draft</SelectItem>
                                        <SelectItem value="UNLISTED">Hidden</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="category">Category</Label>
                                <Select
                                    name="category"
                                    value={selectedCategory}
                                    onValueChange={(value) => {
                                        setSelectedCategory(value);
                                        setSelectedType(""); // Reset type when category changes
                                    }}
                                >
                                    <SelectTrigger id="category">
                                        <SelectValue placeholder="Select category" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {PROPERTY_TYPES.map((cat) => (
                                            <SelectItem key={cat.category_key} value={cat.category_key}>
                                                {cat.category_label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="type">Type</Label>
                                <Select
                                    name="type"
                                    value={selectedType}
                                    onValueChange={setSelectedType}
                                    disabled={!selectedCategory}
                                >
                                    <SelectTrigger id="type">
                                        <SelectValue placeholder="Select type" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {selectedCategory ? (
                                            PROPERTY_TYPES.find(c => c.category_key === selectedCategory)?.subtypes.map((sub) => (
                                                <SelectItem key={sub.subtype_key} value={sub.subtype_key}>
                                                    {sub.subtype_label}
                                                </SelectItem>
                                            ))
                                        ) : (
                                            <div className="p-2 text-sm text-muted-foreground">Please select a category first</div>
                                        )}
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="condition">Condition</Label>
                                <Select name="condition" defaultValue={property?.condition || ""}>
                                    <SelectTrigger id="condition">
                                        <SelectValue placeholder="Select condition" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {PROPERTY_CONDITIONS.map((c) => (
                                            <SelectItem key={c.key} value={c.key}>
                                                {c.label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="source">Source</Label>
                                <Select name="source" defaultValue={property?.source || "Estio"}>
                                    <SelectTrigger id="source">
                                        <SelectValue placeholder="Select source" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="Estio">Estio</SelectItem>
                                        {PROPERTY_SOURCES.map((s) => (
                                            <SelectItem key={s.key} value={s.key}>
                                                {s.label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="sortOrder">Sort order</Label>
                                <Input type="number" id="sortOrder" name="sortOrder" defaultValue={property?.sortOrder || 0} />
                            </div>

                            <div className="flex items-center space-x-2 pt-8">
                                <Checkbox id="featured" name="featured" defaultChecked={property?.featured} />
                                <Label htmlFor="featured">Featured property</Label>
                            </div>
                        </div>

                        <div className={`space-y-2 ${activeLanguage !== 'en' ? 'hidden' : ''}`}>
                            <Label htmlFor="description">Description</Label>
                            <RichTextEditor
                                content={description}
                                onChange={setDescription}
                                placeholder="Property description..."
                                className="min-h-[150px]"
                            />
                            <input type="hidden" name="description" value={description} />
                        </div>
                    </TabsContent>

                    <TabsContent value="pricing" className="space-y-4 py-4 data-[state=inactive]:hidden" forceMount={true}>
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            <div className="space-y-2">
                                <Label htmlFor="price">Price</Label>
                                <Input type="number" id="price" name="price" defaultValue={property?.price} required />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="currency">Currency</Label>
                                <Select name="currency" defaultValue={property?.currency || "EUR"}>
                                    <SelectTrigger id="currency">
                                        <SelectValue placeholder="Select currency" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="EUR">EUR (€)</SelectItem>
                                        <SelectItem value="USD">USD ($)</SelectItem>
                                        <SelectItem value="GBP">GBP (£)</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="rentalPeriod">Rental period</Label>
                                <Select name="rentalPeriod" defaultValue={property?.rentalPeriod || "n/a"}>
                                    <SelectTrigger id="rentalPeriod">
                                        <SelectValue placeholder="Select period" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="n/a">n/a</SelectItem>
                                        <SelectItem value="/day">/day</SelectItem>
                                        <SelectItem value="/week">/week</SelectItem>
                                        <SelectItem value="/month">/month</SelectItem>
                                        <SelectItem value="/year">/year</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="communalFees">Communal fees</Label>
                                <div className="flex items-center gap-2">
                                    <Input type="number" id="communalFees" name="communalFees" defaultValue={property?.communalFees} />
                                    <span className="text-sm text-form-muted">/mo</span>
                                </div>
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="deposit">Deposit (text)</Label>
                                <Input id="deposit" name="deposit" defaultValue={property?.deposit || ""} placeholder="e.g. 2 months rent" />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="depositValue">Deposit amount</Label>
                                <Input type="number" id="depositValue" name="depositValue" defaultValue={property?.depositValue} />
                            </div>
                            <div className="flex items-center space-x-2 pt-8">
                                <Checkbox id="priceIncludesCommunalFees" name="priceIncludesCommunalFees" defaultChecked={property?.priceIncludesCommunalFees} />
                                <Label htmlFor="priceIncludesCommunalFees">Price includes communal fees</Label>
                            </div>
                            <div className="flex items-center space-x-2 pt-8">
                                <Checkbox id="billsTransferable" name="billsTransferable" defaultChecked={property?.billsTransferable} />
                                <Label htmlFor="billsTransferable">Bills are transferable</Label>
                            </div>
                        </div>
                    </TabsContent>



                    <TabsContent value="location" className="space-y-4 py-4 data-[state=inactive]:hidden" forceMount={true}>
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            <div className="space-y-2 col-span-2">
                                <Label htmlFor="addressLine1">Address line 1</Label>
                                <Input id="addressLine1" name="addressLine1" defaultValue={property?.addressLine1 || ""} />
                            </div>
                            <div className="space-y-2 col-span-2">
                                <Label htmlFor="addressLine2">Address line 2</Label>
                                <Input id="addressLine2" name="addressLine2" defaultValue={property?.addressLine2 || ""} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="city">City</Label>
                                <Input id="city" name="city" defaultValue={property?.city || ""} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="postalCode">Postal code</Label>
                                <Input id="postalCode" name="postalCode" defaultValue={property?.postalCode || ""} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="propertyLocation">District or region</Label>
                                <Select
                                    name="propertyLocation"
                                    value={selectedDistrict}
                                    onValueChange={(value) => {
                                        setSelectedDistrict(value);
                                        setSelectedArea(""); // Reset area when district changes
                                    }}
                                >
                                    <SelectTrigger id="propertyLocation">
                                        <SelectValue placeholder="Select district" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {PROPERTY_LOCATIONS.map((d) => (
                                            <SelectItem key={d.district_key} value={d.district_key}>
                                                {d.district_label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="propertyArea">Area or village</Label>
                                <SearchableSelect
                                    name="propertyArea"
                                    value={selectedArea}
                                    onChange={setSelectedArea}
                                    options={selectedDistrict ? (
                                        PROPERTY_LOCATIONS.find(d => d.district_key === selectedDistrict)?.locations
                                            .slice()
                                            .sort((a, b) => a.label.localeCompare(b.label))
                                            .map((loc) => ({
                                                value: loc.key,
                                                label: loc.label
                                            })) || []
                                    ) : []}
                                    placeholder={selectedDistrict ? "Select area" : "Please select a district first"}
                                    searchPlaceholder="Search area..."
                                    disabled={!selectedDistrict}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="country">Country</Label>
                                <Input id="country" name="country" defaultValue={property?.country || "Cyprus"} />
                            </div>
                        </div>
                        <div className="grid grid-cols-1 gap-4 border-t pt-4 md:grid-cols-2">
                            <div className="space-y-2">
                                <Label htmlFor="latitude">Latitude</Label>
                                <Input type="number" step="any" id="latitude" name="latitude" defaultValue={property?.latitude} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="longitude">Longitude</Label>
                                <Input type="number" step="any" id="longitude" name="longitude" defaultValue={property?.longitude} />
                            </div>

                        </div>


                    </TabsContent>


                    <TabsContent value="specs" className="space-y-4 py-4 data-[state=inactive]:hidden" forceMount={true}>
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            <div className="space-y-2">
                                <Label htmlFor="bedrooms">Bedrooms</Label>
                                <Input type="number" id="bedrooms" name="bedrooms" defaultValue={property?.bedrooms} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="bathrooms">Bathrooms</Label>
                                <Input type="number" id="bathrooms" name="bathrooms" defaultValue={property?.bathrooms} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="areaSqm">Total covered area (m²)</Label>
                                <Input type="number" id="areaSqm" name="areaSqm" defaultValue={property?.areaSqm} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="coveredAreaSqm">Internal covered (m²)</Label>
                                <Input type="number" id="coveredAreaSqm" name="coveredAreaSqm" defaultValue={property?.coveredAreaSqm} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="coveredVerandaSqm">Covered veranda (m²)</Label>
                                <Input type="number" id="coveredVerandaSqm" name="coveredVerandaSqm" defaultValue={property?.coveredVerandaSqm} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="uncoveredVerandaSqm">Uncovered veranda (m²)</Label>
                                <Input type="number" id="uncoveredVerandaSqm" name="uncoveredVerandaSqm" defaultValue={property?.uncoveredVerandaSqm} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="basementSqm">Basement (m²)</Label>
                                <Input type="number" id="basementSqm" name="basementSqm" defaultValue={property?.basementSqm} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="plotAreaSqm">Plot area (m²)</Label>
                                <Input type="number" id="plotAreaSqm" name="plotAreaSqm" defaultValue={property?.plotAreaSqm} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="buildYear">Build year</Label>
                                <Input type="number" id="buildYear" name="buildYear" defaultValue={property?.buildYear} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="floor">Floor</Label>
                                <Input type="number" id="floor" name="floor" defaultValue={property?.floor} />
                            </div>
                        </div>

                        <div className="space-y-4 pt-4 border-t border-form-line">
                            <h3 className="text-sm font-semibold text-form-ink">Features</h3>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                {FEATURE_CATEGORIES.map((category) => (
                                    <div key={category.label} className="space-y-3">
                                        <h3 className="text-sm font-semibold text-form-ink">{category.label}</h3>
                                        <div className="grid grid-cols-1 gap-2">
                                            {category.items.map((feature) => (
                                                <div key={feature.key} className="flex items-center space-x-2">
                                                    <Checkbox
                                                        id={`feature-${feature.key}`}
                                                        name="features"
                                                        value={feature.key}
                                                        defaultChecked={property?.features?.includes(feature.key)}
                                                    />
                                                    <Label
                                                        htmlFor={`feature-${feature.key}`}
                                                        className="text-sm font-normal cursor-pointer"
                                                    >
                                                        {feature.label}
                                                    </Label>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </TabsContent>



                    <TabsContent value="publish" className="space-y-4 py-4 data-[state=inactive]:hidden" forceMount={true}>
                        <div className="space-y-4">
                            <div className="space-y-2">
                                <Label htmlFor="slug">Slug (URL path)</Label>
                                <Input id="slug" name="slug" defaultValue={property?.slug || ""} placeholder="auto-generated-if-empty" />
                            </div>
                            <div className={`space-y-2 ${activeLanguage !== 'en' ? 'hidden' : ''}`}>
                                <Label htmlFor="metaTitle">Meta title</Label>
                                <Input id="metaTitle" name="metaTitle" defaultValue={property?.metaTitle || ""} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="metaKeywords">Meta keywords</Label>
                                <Input id="metaKeywords" name="metaKeywords" defaultValue={property?.metaKeywords || ""} placeholder="comma, separated, keywords" />
                            </div>
                            <div className={`space-y-2 ${activeLanguage !== 'en' ? 'hidden' : ''}`}>
                                <Label htmlFor="metaDescription">Meta description</Label>
                                <Textarea id="metaDescription" name="metaDescription" defaultValue={property?.metaDescription || ""} />
                            </div>
                        </div>

                        <div className="space-y-4 pt-4 border-t border-form-line">
                            <h3 className="text-sm font-semibold text-form-ink">Publishing information</h3>
                            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                                {/* Created By Column */}
                                <div className="space-y-2">
                                    <Label className="text-xs text-form-muted">Created by</Label>

                                    {/* Display Logic: Prioritize Original Creator if imported */}
                                    <div className="font-medium text-sm">
                                        {property?.creator?.name ? (
                                            // Case 1: Linked to a real System User
                                            <span className="text-form-added-text flex items-center gap-1">
                                                {property.creator.name}
                                                <span className="text-xs text-form-added-text font-normal">(Linked)</span>
                                            </span>
                                        ) : originalCreatorName ? (
                                            // Case 2: Imported Name exists (Unlinked)
                                            <span className="text-form-ink">
                                                {originalCreatorName}
                                                <span className="block text-xs text-form-muted font-normal">Imported (Unlinked)</span>
                                            </span>
                                        ) : (
                                            // Case 3: Standard System Creation
                                            <span className="text-form-muted">System / Current User</span>
                                        )}
                                    </div>

                                    {/* Edit Import Details - Always allow editing metadata to facilitate future linking */}
                                    <div className="p-3 bg-form-soft rounded-lg space-y-2">
                                        <Label className="text-xs font-semibold">Legacy CRM data</Label>
                                        <div className="space-y-4">
                                            <div>
                                                <Label className="text-xs text-form-muted">Original name</Label>
                                                <Input
                                                    value={originalCreatorName}
                                                    onChange={(e) => setOriginalCreatorName(e.target.value)}
                                                    name="originalCreatorName"
                                                    className="mt-1"
                                                    placeholder="e.g. John Doe"
                                                    disabled={!!property?.creator}
                                                />
                                            </div>
                                            <div>
                                                <Label className="text-xs text-form-muted">Original email (for linking)</Label>
                                                <Input
                                                    value={originalCreatorEmail}
                                                    onChange={(e) => setOriginalCreatorEmail(e.target.value)}
                                                    name="originalCreatorEmail"
                                                    className="mt-1"
                                                    placeholder="e.g. john@example.com"
                                                    disabled={!!property?.creator}
                                                />
                                                <p className="text-xs text-form-muted pt-1">
                                                    {property?.creator?.name
                                                        ? "User linked. Fields are locked."
                                                        : "Enter email and save property to auto-link user."}
                                                </p>
                                            </div>
                                        </div>
                                        <div>
                                            <Label className="text-xs text-form-muted">
                                                Original date
                                            </Label>
                                            {originalCreatedAt ? (
                                                <Input
                                                    name="originalCreatedAt_display"
                                                    value={new Date(originalCreatedAt).toLocaleString()}
                                                    readOnly
                                                    className="h-8 text-sm bg-form-soft text-form-muted"
                                                />
                                            ) : property?.createdAt ? (
                                                <div className="text-sm text-form-muted">System: {new Date(property.createdAt).toLocaleString()}</div>
                                            ) : (
                                                <div className="text-sm text-form-muted">Not available</div>
                                            )}
                                            {/* Hidden input to ensure value is submitted if not changed */}
                                            <input type="hidden" name="originalCreatedAt" value={originalCreatedAt} />
                                        </div>
                                    </div>
                                </div>

                                {/* Updated By Column */}
                                <div className="space-y-2">
                                    <Label className="text-xs text-form-muted">Updated by</Label>
                                    <div className="font-medium text-sm">{property?.updater?.name || "System/Unknown"}</div>

                                    {/* Edit Import Details (Updated At) */}
                                    {originalUpdatedAt && (
                                        <div className="p-3 bg-form-soft rounded-lg space-y-2 mt-6">
                                            <div>
                                                <Label className="text-xs text-form-muted">
                                                    Original last update
                                                </Label>
                                                <Input
                                                    name="originalUpdatedAt_display"
                                                    value={new Date(originalUpdatedAt).toLocaleString()}
                                                    readOnly
                                                    className="h-8 text-sm bg-form-soft text-form-muted"
                                                />
                                                <input type="hidden" name="originalUpdatedAt" value={originalUpdatedAt} />
                                            </div>
                                        </div>
                                    )}
                                    {!originalUpdatedAt && property?.updatedAt && (
                                        <div className="text-sm text-form-muted">System: {new Date(property.updatedAt).toLocaleString()}</div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </TabsContent>



                    <TabsContent value="media" className="space-y-4 py-4 data-[state=inactive]:hidden" forceMount={true}>
                        <div className="space-y-6">
                            {/* Images Section */}
                            <div className="space-y-4">
                                <div className="flex flex-col gap-3 rounded-lg bg-form-soft p-3 sm:flex-row sm:items-center sm:justify-between">
                                    <div className="space-y-0.5">
                                        <h3 className="text-sm font-semibold text-form-ink">Images</h3>
                                        <p className="text-xs text-form-muted">
                                            {visibleImages.length} photo{visibleImages.length === 1 ? "" : "s"}
                                            {imageReorderEnabled ? " · Reorder is on" : " · Swipe images to scroll"}
                                        </p>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <FormButton
                                            type="button"
                                            variant={imageReorderEnabled ? "primary" : "secondary"}
                                            size="sm"
                                            className="shrink-0"
                                            onClick={() => setImageReorderEnabled((current) => !current)}
                                            disabled={visibleImages.length < 2}
                                            title={visibleImages.length < 2 ? "Add at least two photos to reorder" : "Toggle image reorder mode"}
                                        >
                                            {imageReorderEnabled ? <Grip className="mr-1 h-4 w-4" /> : <Lock className="mr-1 h-4 w-4" />}
                                            {imageReorderEnabled ? "Reorder on" : "Locked"}
                                        </FormButton>
                                        <div className="flex items-center gap-1 rounded-md border bg-background p-1">
                                            <button
                                                type="button"
                                                onClick={() => setGalleryColumns((c) => Math.min(c + 1, 8))}
                                                disabled={galleryColumns >= 8}
                                                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                                                title="Smaller thumbnails (more per row)"
                                                aria-label="Show more thumbnails per row"
                                            >
                                                <ZoomOut className="h-4 w-4" />
                                            </button>
                                            <span className="w-6 text-center text-xs tabular-nums text-muted-foreground">{galleryColumns}</span>
                                            <button
                                                type="button"
                                                onClick={() => setGalleryColumns((c) => Math.max(c - 1, 2))}
                                                disabled={galleryColumns <= 2}
                                                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                                                title="Larger thumbnails (fewer per row)"
                                                aria-label="Show fewer thumbnails per row"
                                            >
                                                <ZoomIn className="h-4 w-4" />
                                            </button>
                                        </div>
                                    </div>
                                </div>
                                {/* Legacy mediaUrls hidden input for backward compat if needed, but we rely on mediaJson now */}
                                <input type="hidden" name="mediaUrls" value={images.map(i => i.url).join(', ')} />
                                <input type="hidden" name="mediaJson" value={JSON.stringify(images)} />
                                <input
                                    type="hidden"
                                    name="imagePromptProfilesUpsertsJson"
                                    value={JSON.stringify(stagedPromptProfileUpserts)}
                                />

                                <div className="space-y-4 mb-4">
                                    <DndContext
                                        sensors={sensors}
                                        collisionDetection={closestCenter}
                                        onDragEnd={imageReorderEnabled ? handleDragEnd : undefined}
                                    >
                                        <SortableContext
                                            items={visibleImages.map((img) => getPropertyMediaIdentity(img))}
                                            strategy={rectSortingStrategy}
                                        >
                                            <div
                                                className="grid gap-3 sm:gap-4"
                                                style={{
                                                    gridTemplateColumns: `repeat(auto-fill, minmax(${Math.max(112, Math.round(720 / Math.max(2, galleryColumns)))}px, 1fr))`,
                                                }}
                                            >
                                                {visibleImages.map((img, index) => {
                                                    const uniqueId = getPropertyMediaIdentity(img);
                                                    const canEnhance = Boolean(
                                                        property?.id
                                                        && property.id !== "new"
                                                        && persistedImageKeys.has(uniqueId)
                                                    );
                                                    const overlayState = resolvePropertyImageOverlayState(img, images);
                                                    const canRevert = canRevertAiGeneratedImage(img, images);
                                                    return (
                                                        <SortableImage
                                                            key={uniqueId}
                                                            id={uniqueId}
                                                            onRemove={() => handleRemoveImage(uniqueId)}
                                                            onOpen={() => handleOpenImageViewer(index)}
                                                            removeLabel={`Remove image ${index + 1}`}
                                                            reorderEnabled={imageReorderEnabled}
                                                        >
                                                            {img.cloudflareImageId ? (
                                                                <CloudflareImage
                                                                    imageId={img.cloudflareImageId}
                                                                    variant="public"
                                                                    className="w-full h-full object-cover"
                                                                    width={300}
                                                                    height={300}
                                                                    alt={`Property Image ${index + 1}`}
                                                                />
                                                            ) : (
                                                                <img src={img.url} alt={`Property ${index + 1}`} className="w-full h-full object-cover" />
                                                            )}
                                                            <div className="absolute left-2 top-2 z-10">
                                                                <PropertyImageAiTags
                                                                    isAiGenerated={overlayState.isAiGenerated}
                                                                    hasOriginalAvailable={overlayState.hasOriginalAvailable}
                                                                />
                                                            </div>
                                                            <button
                                                                type="button"
                                                                data-image-action="true"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    if (!canEnhance) return;
                                                                    setEnhanceImageIndex(index);
                                                                    setEnhanceDialogOpen(true);
                                                                }}
                                                                onPointerDown={(e) => e.stopPropagation()}
                                                                disabled={!canEnhance}
                                                                className="absolute bottom-2 left-2 inline-flex min-h-8 items-center gap-1 rounded-md bg-black/75 px-2 py-1 text-xs font-medium text-white shadow-sm transition hover:bg-black/85 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-0"
                                                                title={canEnhance ? "Enhance this image with AI" : "Save property first to enable AI enhancement for this image"}
                                                            >
                                                                <Sparkles className="h-3 w-3" />
                                                                Enhance
                                                            </button>
                                                            {canRevert ? (
                                                                <button
                                                                    type="button"
                                                                    data-image-action="true"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        handleRevertAiImage(uniqueId);
                                                                    }}
                                                                    onPointerDown={(e) => e.stopPropagation()}
                                                                    className="absolute bottom-2 right-2 inline-flex min-h-8 items-center gap-1 rounded-md bg-white/90 px-2 py-1 text-xs font-medium text-foreground shadow-sm transition hover:bg-white sm:min-h-0"
                                                                >
                                                                    Revert
                                                                </button>
                                                            ) : null}
                                                        </SortableImage>
                                                    );
                                                })}
                                            </div>
                                        </SortableContext>
                                    </DndContext>
                                </div>

                                <CloudflareImageUploader
                                    locationId={locationId}
                                    onUploaded={(imageId) => {
                                        // Construct URL for display/fallback
                                        // Uses the accountHash passed from server or empty string if missing (should be handled)
                                        const url = `https://imagedelivery.net/${process.env.NEXT_PUBLIC_CLOUDFLARE_IMAGES_ACCOUNT_HASH || accountHash || 'MISSING_HASH'}/${imageId}/public`;
                                        setImages(prev => [...prev, {
                                            url,
                                            cloudflareImageId: imageId,
                                            kind: 'IMAGE',
                                            sortOrder: prev.length,
                                            metadata: undefined,
                                        }]);
                                    }}
                                    buttonLabel="Upload Image"
                                />

                                <PropertyImageViewer
                                    visibleImages={visibleImages}
                                    allImages={images}
                                    open={imageViewerOpen}
                                    activeIndex={imageViewerIndex}
                                    onOpenChange={setImageViewerOpen}
                                    onActiveIndexChange={(nextIndex) => {
                                        setImageViewerIndex(nextIndex);
                                        setPersistentOriginalPreview(false);
                                        setHoldOriginalPreview(false);
                                    }}
                                    persistentOriginalPreview={persistentOriginalPreview}
                                    holdOriginalPreview={holdOriginalPreview}
                                    onPersistentOriginalPreviewChange={setPersistentOriginalPreview}
                                    onHoldOriginalPreviewChange={setHoldOriginalPreview}
                                />

                                <PropertyImageEnhanceDialog
                                    open={enhanceDialogOpen}
                                    onOpenChange={setEnhanceDialogOpen}
                                    locationId={locationId}
                                    propertyId={property?.id}
                                    image={selectedEnhanceImage}
                                    imageIndex={enhanceImageIndex ?? 0}
                                    imageCount={visibleImages.length}
                                    usageCurrency={property?.currency || "EUR"}
                                    onNavigateImage={setEnhanceImageIndex}
                                    roomPromptProfiles={effectivePromptProfiles}
                                    precisionRemoveEnabled={precisionRemoveEnabled}
                                    canRevertActiveSource={canRevertSelectedEnhanceImage}
                                    onRevertActiveSource={() => {
                                        if (!selectedEnhanceImageIdentity) return;
                                        setImages((prev) => revertAiGeneratedReplacement(prev, selectedEnhanceImageIdentity));
                                    }}
                                    onApplyVariant={({ url, cloudflareImageId, applyMode, promptProfileUpsert }) => {
                                        if (promptProfileUpsert) {
                                            setStagedPromptProfileUpserts((prev) => {
                                                const next = prev.filter((entry) => entry.roomTypeKey !== promptProfileUpsert.roomTypeKey);
                                                next.push(promptProfileUpsert);
                                                return next;
                                            });
                                        }
                                        setImages((prev) => {
                                            if (!selectedEnhanceImageIdentity) {
                                                return prev;
                                            }
                                            return applyAiGeneratedImage({
                                                images: prev,
                                                sourceImageIdentity: selectedEnhanceImageIdentity,
                                                generatedImage: {
                                                    url,
                                                    cloudflareImageId,
                                                },
                                                applyMode,
                                            });
                                        });
                                    }}
                                />
                            </div>

                            {/* Videos Section */}
                            <div className="space-y-4 pt-4 border-t">
                                <h3 className="text-sm font-semibold text-form-ink">Videos</h3>
                                <input type="hidden" name="videoUrls" value={videoUrls.join('\n')} />

                                <div className="space-y-2 mb-4">
                                    {videoUrls.map((url, index) => (
                                        <div key={index} className="flex items-center justify-between rounded-lg bg-form-soft p-2">
                                            <span className="min-w-0 flex-1 truncate text-sm">{url}</span>
                                            <button
                                                type="button"
                                                onClick={() => handleRemoveMedia('video', index)}
                                                className="text-form-muted hover:text-form-danger"
                                                aria-label="Remove video"
                                            >
                                                <X className="h-4 w-4" />
                                            </button>
                                        </div>
                                    ))}
                                </div>

                                <MediaUploader
                                    locationId={locationId}
                                    onUploadComplete={(url) => setVideoUrls(prev => [...prev, url])}
                                    acceptedTypes="video/*"
                                    label="drop your videos here"
                                />
                            </div>

                            {/* Documents Section */}
                            <div className="space-y-4 pt-4 border-t">
                                <h3 className="text-sm font-semibold text-form-ink">Documents</h3>
                                <input type="hidden" name="documentUrls" value={documentUrls.join('\n')} />
                                <input type="hidden" name="ownerCompanyId" value={selectedOwnerCompanyId} />

                                <div className="space-y-2 mb-4">
                                    {documentUrls.map((url, index) => (
                                        <div key={index} className="flex items-center justify-between rounded-lg bg-form-soft p-2">
                                            <span className="min-w-0 flex-1 truncate text-sm">{url}</span>
                                            <button
                                                type="button"
                                                onClick={() => handleRemoveMedia('document', index)}
                                                className="text-form-muted hover:text-form-danger"
                                                aria-label="Remove document"
                                            >
                                                <X className="h-4 w-4" />
                                            </button>
                                        </div>
                                    ))}
                                </div>

                                <MediaUploader
                                    locationId={locationId}
                                    onUploadComplete={(url) => setDocumentUrls(prev => [...prev, url])}
                                    acceptedTypes=".pdf,.doc,.docx"
                                    label="drop your documents here"
                                />
                            </div>
                        </div>
                    </TabsContent>

                    <TabsContent value="stakeholders" className="space-y-6 py-4 data-[state=inactive]:hidden" forceMount={true}>
                        {/* Owner Section */}
                        <div className="space-y-2 rounded-lg bg-form-soft p-4">
                            <h3 className="text-sm font-semibold text-form-ink">Owner</h3>
                            <div className="space-y-2">
                                <Label>Select owner</Label>
                                <div className="flex flex-col gap-2 sm:flex-row">
                                    <SearchableSelect
                                        name="ownerId"
                                        value={selectedOwnerId}
                                        onChange={setSelectedOwnerId}
                                        options={contacts.map(c => {
                                            let label = c.name;
                                            if (c.email) label += ` (${c.email})`;
                                            if (c.phone) label += ` - ${c.phone}`;
                                            return { value: c.id, label };
                                        })}
                                        placeholder="Select Owner..."
                                        searchPlaceholder="Search contacts..."
                                        className="flex-1"
                                    />
                                    <ContactDialog
                                        locationId={locationId}
                                        roleName="Owner"
                                        onSuccess={(newContact) => {
                                            // Add or update contact in list
                                            setContacts(prev => {
                                                const exists = prev.some(c => c.id === newContact.id);
                                                if (exists) {
                                                    return prev.map(c => c.id === newContact.id ? newContact : c).sort((a, b) => a.name.localeCompare(b.name));
                                                }
                                                return [...prev, newContact].sort((a, b) => a.name.localeCompare(b.name));
                                            });
                                            setSelectedOwnerId(newContact.id);
                                        }}
                                    />
                                </div>
                                {selectedOwnerId && (() => {
                                    const owner = contacts.find(c => c.id === selectedOwnerId);
                                    if (!owner) return null;
                                    return (
                                        <div className="mt-2 p-3 bg-white rounded border text-sm space-y-1 relative group">
                                            <div className="absolute top-2 right-2 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                                                <ContactDialog
                                                    locationId={locationId}
                                                    roleName="Owner"
                                                    contact={owner}
                                                    trigger={
                                                        <Button variant="ghost" size="icon" className="h-6 w-6">
                                                            <Pencil className="h-3 w-3" />
                                                        </Button>
                                                    }
                                                    onSuccess={(updatedContact) => {
                                                        setContacts(prev => prev.map(c => c.id === updatedContact.id ? updatedContact : c).sort((a, b) => a.name.localeCompare(b.name)));
                                                    }}
                                                />
                                            </div>
                                            <div className="font-semibold pr-6">{owner.name}</div>
                                            {owner.email && <div><span className="text-muted-foreground mr-2">Email</span>{owner.email}</div>}
                                            {owner.phone && <div><span className="text-muted-foreground mr-2">Phone</span>{owner.phone}</div>}
                                            {owner.message && (
                                                <div className="pt-2 border-t mt-2">
                                                    <span className="text-muted-foreground text-xs">Notes or company</span>
                                                    <div className="whitespace-pre-wrap text-form-body">{owner.message}</div>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })()}
                            </div>
                        </div>

                        {/* Developer Section */}
                        <div className="space-y-2 rounded-lg bg-form-soft p-4">
                            <h3 className="text-sm font-semibold text-form-ink">Developer</h3>
                            <div className="space-y-2">
                                <Label>Select developer</Label>
                                <div className="flex flex-col gap-2 sm:flex-row">
                                    <SearchableSelect
                                        name="developerId"
                                        value={selectedDeveloperId}
                                        onChange={setSelectedDeveloperId}
                                        options={developers.map(c => ({ value: c.id, label: c.name }))}
                                        placeholder="Select Developer..."
                                        searchPlaceholder="Search companies..."
                                        className="flex-1"
                                    />
                                    <AddCompanyDialog
                                        locationId={locationId}
                                        type="Developer"
                                        onSuccess={(newCompany) => {
                                            setDevelopers(prev => [...prev, newCompany].sort((a, b) => a.name.localeCompare(b.name)));
                                            setSelectedDeveloperId(newCompany.id);
                                        }}
                                    />
                                </div>
                            </div>
                        </div>

                        {/* External Agent Section */}
                        <div className="space-y-2 rounded-lg bg-form-soft p-4">
                            <h3 className="text-sm font-semibold text-form-ink">External agent</h3>
                            <div className="space-y-2">
                                <Label>Select agent</Label>
                                <div className="flex flex-col gap-2 sm:flex-row">
                                    <SearchableSelect
                                        name="agentId"
                                        value={selectedAgentId}
                                        onChange={setSelectedAgentId}
                                        options={contacts.map(c => ({ value: c.id, label: c.name }))}
                                        placeholder="Select Agent..."
                                        searchPlaceholder="Search contacts..."
                                        className="flex-1"
                                    />
                                    <ContactDialog
                                        locationId={locationId}
                                        roleName="Agent"
                                        onSuccess={(newContact) => {
                                            // Add or update contact in list
                                            setContacts(prev => {
                                                const exists = prev.some(c => c.id === newContact.id);
                                                if (exists) {
                                                    return prev.map(c => c.id === newContact.id ? newContact : c).sort((a, b) => a.name.localeCompare(b.name));
                                                }
                                                return [...prev, newContact].sort((a, b) => a.name.localeCompare(b.name));
                                            });
                                            setSelectedAgentId(newContact.id);
                                        }}
                                    />
                                </div>
                            </div>
                        </div>

                        {/* Maintenance Contacts Section */}
                        <div className="space-y-2 rounded-lg bg-form-soft p-4">
                            <h3 className="text-sm font-semibold text-form-ink">Maintenance contacts</h3>
                            <div className="space-y-2">
                                <Label>Select maintenance contacts</Label>
                                <div className="flex flex-col gap-2 sm:flex-row">
                                    <div className="flex-1">
                                        <MultiPropertySelect
                                            name="maintenanceIds"
                                            options={contacts.map(c => {
                                                let label = c.name;
                                                if (c.email) label += ` (${c.email})`;
                                                if (c.phone) label += ` - ${c.phone}`;
                                                return { value: c.id, label };
                                            })}
                                            value={selectedMaintenanceIds}
                                            onChange={setSelectedMaintenanceIds}
                                            placeholder="Select maintenance contacts..."
                                            searchPlaceholder="Search contacts..."
                                        />
                                    </div>
                                    <ContactDialog
                                        locationId={locationId}
                                        roleName="Maintenance"
                                        contactType="Maintenance"
                                        roleType="property"
                                        roleValue="maintenance"
                                        entityId={property?.id}
                                        disabled={!canCreateMaintenanceContact}
                                        onSuccess={(newContact) => {
                                            setContacts(prev => {
                                                const exists = prev.some(c => c.id === newContact.id);
                                                if (exists) {
                                                    return prev.map(c => c.id === newContact.id ? newContact : c).sort((a, b) => a.name.localeCompare(b.name));
                                                }
                                                return [...prev, newContact].sort((a, b) => a.name.localeCompare(b.name));
                                            });
                                            setSelectedMaintenanceIds(prev => prev.includes(newContact.id) ? prev : [...prev, newContact.id]);
                                        }}
                                    />
                                </div>
                                {!canCreateMaintenanceContact && (
                                    <p className="text-xs text-muted-foreground">Save the property first to add new maintenance contacts.</p>
                                )}
                            </div>
                        </div>
                    </TabsContent>

                    <TabsContent value="notes" className="space-y-6 py-4 data-[state=inactive]:hidden" forceMount={true}>
                        {/* Internal Property Notes */}
                        <div className="space-y-2 rounded-lg bg-form-soft p-4">
                            <h3 className="text-sm font-semibold text-form-ink">Internal notes <span className="font-normal text-form-muted">(about this property, internal use only)</span></h3>
                            <div className="space-y-2">
                                <Label htmlFor="internalNotes">Property notes</Label>
                                <Textarea id="internalNotes" name="internalNotes" defaultValue={property?.internalNotes || ""} className="min-h-[150px]" />
                            </div>
                        </div>

                        {/* Developer / Agent Ref. No URL */}
                        <div className="space-y-2 rounded-lg bg-form-soft p-4">
                            <h3 className="text-sm font-semibold text-form-ink">Developer or agent reference</h3>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label htmlFor="agentRef">Agent reference</Label>
                                    <Input id="agentRef" name="agentRef" defaultValue={property?.agentRef || ""} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="agentUrl">Agent URL</Label>
                                    <Input id="agentUrl" name="agentUrl" defaultValue={property?.agentUrl || ""} />
                                </div>
                            </div>
                        </div>

                        <div className="space-y-2 rounded-lg bg-form-soft p-4">
                            <h3 className="text-sm font-semibold text-form-ink">Public listing link</h3>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-2 md:col-span-2">
                                    <Label htmlFor="externalPublicUrl">External public URL override</Label>
                                    <Input
                                        id="externalPublicUrl"
                                        name="externalPublicUrl"
                                        defaultValue={property?.externalPublicUrl || ""}
                                        placeholder="https://example.com/properties/…"
                                    />
                                    <input type="hidden" name="externalPublicUrlSource" value={property?.externalPublicUrlSource || "manual"} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="legacyCrmPropertyId">Old CRM Property ID</Label>
                                    <Input id="legacyCrmPropertyId" name="legacyCrmPropertyId" defaultValue={property?.legacyCrmPropertyId || ""} />
                                </div>
                            </div>
                        </div>

                        {/* Project / Development Details */}
                        <div className="space-y-2 rounded-lg bg-form-soft p-4">
                            <h3 className="text-sm font-semibold text-form-ink">Project or development</h3>
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                <div className="space-y-2">
                                    <Label htmlFor="projectName">Project name</Label>
                                    <div className="flex flex-col gap-2 sm:flex-row">
                                        <div className="flex-1">
                                            <SearchableSelect
                                                name="projectIdSelect"
                                                value={selectedProjectId}
                                                onChange={(val) => {
                                                    setSelectedProjectId(val);
                                                    setFormVersion(v => v + 1); // Rerender
                                                }}
                                                options={projects.map(p => ({ value: p.id, label: p.name }))}
                                                placeholder="Select Project..."
                                                searchPlaceholder="Search projects..."
                                                className="w-full"
                                            />
                                        </div>
                                        {/* Edit Project Button */}
                                        {selectedProjectId && (() => {
                                            const proj = projects.find(p => p.id === selectedProjectId);
                                            if (proj) {
                                                return (
                                                    <ProjectDialog
                                                        locationId={locationId}
                                                        project={proj}
                                                        triggerButton={
                                                            <Button type="button" variant="outline" size="icon" title="Edit Project">
                                                                <Pencil className="h-4 w-4" />
                                                            </Button>
                                                        }
                                                        onSuccess={(updatedProject) => {
                                                            setProjects(prev => prev.map(p => p.id === updatedProject.id ? updatedProject : p).sort((a, b) => a.name.localeCompare(b.name)));
                                                        }}
                                                    />
                                                )
                                            }
                                            return null;
                                        })()}

                                        <ProjectDialog
                                            locationId={locationId}
                                            onSuccess={(newProject) => {
                                                setProjects(prev => [...prev, newProject].sort((a, b) => a.name.localeCompare(b.name)));
                                                setSelectedProjectId(newProject.id);
                                            }}
                                            triggerButton={
                                                <Button type="button" variant="outline" size="icon" title="Create New Project">
                                                    <Plus className="h-4 w-4" />
                                                </Button>
                                            }
                                        />
                                    </div>
                                    <input type="hidden" name="projectId" value={selectedProjectId} />
                                    <input type="hidden" name="projectName" value={projects.find(p => p.id === selectedProjectId)?.name || ""} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="unitNumber">Flat / House No</Label>
                                    <Input id="unitNumber" name="unitNumber" defaultValue={property?.unitNumber || ""} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="managementCompany">Management company</Label>
                                    <div className="flex flex-col gap-2 sm:flex-row">
                                        <SearchableSelect
                                            name="managementCompanyId"
                                            value={selectedManagementCompanyId}
                                            onChange={setSelectedManagementCompanyId}
                                            options={managementCompanies.map(c => ({ value: c.id, label: c.name }))}
                                            placeholder="Select Management Company..."
                                            searchPlaceholder="Search companies..."
                                            className="flex-1"
                                        />
                                        <AddCompanyDialog
                                            locationId={locationId}
                                            type="Management"
                                            onSuccess={(newCompany) => {
                                                setManagementCompanies(prev => [...prev, newCompany].sort((a, b) => a.name.localeCompare(b.name)));
                                                setSelectedManagementCompanyId(newCompany.id);
                                            }}
                                        />
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Key Holder, Viewings and Directions */}
                        <div className="space-y-2 rounded-lg bg-form-soft p-4">
                            <h3 className="text-sm font-semibold text-form-ink">Key holder, viewings and directions</h3>
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                <div className="space-y-2">
                                    <Label htmlFor="keyHolder">Key holder</Label>
                                    <Input id="keyHolder" name="keyHolder" defaultValue={property?.keyHolder || ""} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="keyBoxCode">Keybox passcode</Label>
                                    <Input id="keyBoxCode" name="keyBoxCode" defaultValue={property?.keyBoxCode || ""} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="officeKeyNumber">Keys in office no.</Label>
                                    <Input id="officeKeyNumber" name="officeKeyNumber" defaultValue={property?.officeKeyNumber || ""} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="occupancyStatus">Occupancy</Label>
                                    <Input id="occupancyStatus" name="occupancyStatus" defaultValue={property?.occupancyStatus || ""} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="viewingContact">Contact for viewings</Label>
                                    <Input id="viewingContact" name="viewingContact" defaultValue={property?.viewingContact || ""} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="viewingNotes">Notes for viewings</Label>
                                    <Input id="viewingNotes" name="viewingNotes" defaultValue={property?.viewingNotes || ""} />
                                </div>
                                <div className="space-y-2 col-span-2">
                                    <Label htmlFor="viewingDirections">Directions for viewings</Label>
                                    <Textarea id="viewingDirections" name="viewingDirections" defaultValue={property?.viewingDirections || ""} className="min-h-[100px]" />
                                </div>
                            </div>
                        </div>

                        {/* Legal and Financial */}
                        <div className="space-y-2 rounded-lg bg-form-soft p-4">
                            <h3 className="text-sm font-semibold text-form-ink">Legal and financial</h3>
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                <div className="space-y-2">
                                    <Label htmlFor="lawyer">Property lawyer</Label>
                                    <Input id="lawyer" name="lawyer" defaultValue={property?.lawyer || ""} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="loanDetails">Property loan</Label>
                                    <Input id="loanDetails" name="loanDetails" defaultValue={property?.loanDetails || ""} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="purchasePrice">Purchase price</Label>
                                    <Input type="number" id="purchasePrice" name="purchasePrice" defaultValue={property?.purchasePrice} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="lowestOffer">Lowest offer</Label>
                                    <Input type="number" id="lowestOffer" name="lowestOffer" defaultValue={property?.lowestOffer} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="landSurveyValue">Land survey value</Label>
                                    <Input type="number" id="landSurveyValue" name="landSurveyValue" defaultValue={property?.landSurveyValue} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="estimatedValue">Property estimated value</Label>
                                    <Input type="number" id="estimatedValue" name="estimatedValue" defaultValue={property?.estimatedValue} />
                                </div>
                            </div>
                        </div>

                        {/* Agency Agreement */}
                        <div className="space-y-2 rounded-lg bg-form-soft p-4">
                            <h3 className="text-sm font-semibold text-form-ink">Agency agreement</h3>
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                                <div className="space-y-2">
                                    <Label htmlFor="agencyAgreement">Agency agreement (sole/multi)</Label>
                                    <Input id="agencyAgreement" name="agencyAgreement" defaultValue={property?.agencyAgreement || ""} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="commission">Agreed commission</Label>
                                    <Input id="commission" name="commission" defaultValue={property?.commission || ""} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="agreementDate">Agreement date</Label>
                                    <Input type="date" id="agreementDate" name="agreementDate" defaultValue={property?.agreementDate ? new Date(property.agreementDate).toISOString().split('T')[0] : ""} />
                                </div>
                                <div className="space-y-2 col-span-3">
                                    <Label htmlFor="agreementNotes">Agreement notes</Label>
                                    <Textarea id="agreementNotes" name="agreementNotes" defaultValue={property?.agreementNotes || ""} className="min-h-[100px]" />
                                </div>
                            </div>
                        </div>
                    </TabsContent>



                </div>
            </Tabs>

            <div className="mt-auto flex shrink-0 flex-col gap-2 border-t border-form-line bg-background px-1 pb-3 pt-3 sm:flex-row sm:gap-4 sm:pb-4">
                <FormButton id="save-property-button" type="submit" variant="primary" disabled={isSubmitting} className="w-full sm:w-auto">
                    {isSubmitting ? "Saving…" : "Save property"}
                </FormButton>
                <FormButton variant="ghost" type="button" onClick={() => onSuccess?.()} disabled={isSubmitting} className="w-full sm:w-auto">
                    Cancel
                </FormButton>

                {property?.id && property.id !== 'new' && (
                    <FormButton
                        type="button"
                        variant="ghost"
                        className="w-full sm:ml-auto sm:w-auto"
                        onClick={handlePushToCrm}
                        disabled={isPushing || isSubmitting}
                    >
                        {isPushing ? "Pushing…" : "Push to old CRM"}
                    </FormButton>
                )}
            </div>
        </form>
    );
}
