'use client';

import { crmGoalLabel, crmGoalValues, crmStageLabel, crmContactTypeLabel, SUBSTO_CONTACT_TYPES } from '@/lib/branding/crm-vocabulary';
import { useCrmVocabulary } from '../../_components/crm-realm';
import { useCrmRealm } from '../../_components/crm-realm';


import { useRouter } from 'next/navigation';
import type { FormEvent } from 'react';
import { useState, useEffect, useActionState, useTransition, useRef, useCallback } from 'react';
import { useFormStatus } from 'react-dom';
import { Button } from '@/components/ui/button';
import { X, Pencil, MessageCircle, MessageCirclePlus } from 'lucide-react';

import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { createContact, updateContact, updateContactIdentityAction, updateContactTypeAction, deleteContactRole, verifyAndHealContact, openOrStartConversationForContact } from '../actions';
import { useToast } from '@/components/ui/use-toast';
import { GoogleSyncManager } from './google-sync-manager';
import { OutlookSyncManager } from './outlook-sync-manager';
import { RefreshCw, Mail } from 'lucide-react';
import { getPropertiesForSelect, getCompaniesForSelect, getUsersForSelect } from '../fetch-helpers';
import { LocationFilter } from '@/components/properties/location-filter';
import { PROPERTY_LOCATIONS } from '@/lib/properties/locations';

import { SearchableSelect } from './searchable-select';
import { MultiPropertySelect } from './multi-property-select';
import { ContactPropertyTypeSelector } from './contact-property-type-selector';
// AI Analyzer moved to Coordinator Panel
import {
    CONTACT_TYPES, CONTACT_TYPE_CONFIG, contactTypeConfigForApp, DEFAULT_CONTACT_TYPE, isKnownContactType, type ContactType,
    LEAD_GOALS, LEAD_PRIORITIES, LEAD_STAGES, REQUIREMENT_STATUSES, REQUIREMENT_CONDITIONS
} from './contact-types';
import {
    normalizeRequirementPriceOption,
    REQUIREMENT_PRICE_SELECT_OPTIONS,
} from '@/lib/contacts/requirement-price-options';
import { LeadScoreBadge } from './lead-score-badge';
import {
    getReplyLanguageLabel,
    REPLY_LANGUAGE_AUTO_VALUE,
    REPLY_LANGUAGE_OPTIONS,
} from '@/lib/ai/reply-language-options';
import { canStartContactConversation } from '@/lib/contacts/conversation-start';

// Types for contact data (used in edit mode)
export type ContactData = {
    id: string;
    name: string | null;
    firstName?: string | null;
    lastName?: string | null;
    email: string | null;
    phone: string | null;
    preferredLang?: string | null;
    languageProfiles?: Array<{
        language: string;
        confidence?: number | null;
        source?: string | null;
    }>;
    locationId: string;
    contactType?: string | null;
    createdAt?: Date | string | null;
    updatedAt?: Date | string | null;

    // Enhanced Demographics
    dateOfBirth?: Date | string | null;
    tags?: string[];

    // Address
    address1?: string | null;
    city?: string | null;
    state?: string | null;
    postalCode?: string | null;
    country?: string | null;

    // Roles (read-only display in edit mode)
    propertyRoles?: {
        id: string;
        role: string;
        propertyId: string;
        property: { title: string; reference?: string | null };
    }[];
    companyRoles?: {
        id: string;
        role: string;
        company: { name: string };
    }[];
    // Lead Details
    leadGoal?: string | null;
    leadPriority?: string;
    leadStage?: string;
    leadSource?: string | null;
    leadScore?: number | null;
    qualificationStage?: string | null;
    leadNextAction?: string | null;
    leadFollowUpDate?: Date | null;
    leadAssignedToAgent?: string | null;
    assignedUserId?: string | null;
    leadOtherDetails?: string | null;
    notes?: string | null; // DB field alias for leadOtherDetails
    // Requirements
    requirementStatus?: string;
    requirementDistrict?: string;
    requirementBedrooms?: string;
    requirementMinPrice?: string;
    requirementMaxPrice?: string;
    requirementCondition?: string;
    requirementOtherDetails?: string | null;
    requirementPropertyTypes?: string[];
    requirementPropertyLocations?: string[];
    // Matching
    matchingPropertiesToMatch?: string;
    matchingEmailMatchedProperties?: string;
    matchingNotificationFrequency?: string;
    matchingLastMatchDate?: Date | null;
    // Properties
    propertiesInterested?: string[];
    propertiesInspected?: string[];
    propertiesEmailed?: string[];
    propertiesMatched?: string[];
    // Property Won
    propertyWonValue?: number | null;
    wonCommission?: number | null;
    propertyWonReference?: string | null;
    propertyWonDate?: Date | null;
    error?: string | null; // Sync Error
    ghlContactId?: string | null;
    googleContactId?: string | null;
    lastGoogleSync?: Date | null;
    payload?: any;
    conversations?: {
        id: string;
        ghlConversationId?: string | null;
        unreadCount: number;
        deletedAt?: Date | null;
        archivedAt?: Date | null;
        lastMessageAt?: Date | null;
    }[];
};

export type ContactIdentityPatch = {
    id: string;
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    preferredLang?: string | null;
    contactType?: string | null;
};

function getRequirementPriceValue(raw?: unknown) {
    return normalizeRequirementPriceOption(raw) || "Any";
}

// Helper to safely display values
const RenderField = ({
    label,
    value,
    children,
    isEditing,
    className = "",
    fieldId,
}: {
    label: string,
    value?: React.ReactNode | string | number | null,
    children: React.ReactNode,
    isEditing: boolean,
    className?: string,
    fieldId?: string,
}) => {
    if (isEditing) {
        return (
            <div className={`space-y-2 ${className}`}>
                <Label htmlFor={fieldId}>{label}</Label>
                {children}
            </div>
        );
    }
    // View Mode
    if (value === null || value === undefined || value === "") return null;
    return (
        <div className={`space-y-1 ${className}`}>
            <Label className="text-xs text-form-muted">{label}</Label>
            <div className="font-medium text-sm p-2 text-form-ink bg-form-soft rounded-md min-h-[36px] flex items-center w-full overflow-hidden text-ellipsis">
                {value}
            </div>
        </div>
    );
};

/** One horizontal Form tab row. It scrolls on narrow screens and never wraps. */
export const contactTabListClass = 'fm-tabs !flex h-auto w-full flex-nowrap justify-start gap-0.5 overflow-x-auto rounded-none bg-transparent p-0';
export const contactTabTriggerClass = 'fm-tab shrink-0 whitespace-nowrap rounded-full border-0 px-3.5 shadow-none data-[state=active]:bg-form-ink data-[state=active]:text-form-canvas data-[state=active]:shadow-none';

interface ContactFormProps {
    initialMode?: 'create' | 'edit' | 'view';
    contact?: ContactData;
    locationId: string;
    onSuccess?: () => void;
    /** Additional content to render inside the form (e.g., viewings tab for edit mode) */
    additionalTabs?: React.ReactNode;
    /** Additional menu items rendered in the edit-mode Actions dropdown */
    editActionsMenuItems?: React.ReactNode;
    /** Additional tab content nodes (for e.g. Viewings tab content) */
    additionalTabContent?: React.ReactNode | ((isEditing: boolean) => React.ReactNode);
    /** Number of additional tabs passed (for grid calculation) */
    additionalTabCount?: number;
    leadSources?: string[];
    isOutlookConnected?: boolean;
    initialData?: Partial<ContactData>;
    onContactSaved?: (patch: ContactIdentityPatch) => void;
    skipRouterRefresh?: boolean;
    onTabChange?: (value: string) => void;
    onShellReady?: () => void;
}

function SubmitButton({ isEditing, isCreating, toggler, saving }: { isEditing: boolean, isCreating: boolean, toggler: (e: React.MouseEvent) => void, saving?: boolean }) {
    const { pending } = useFormStatus();
    const disabled = pending || !!saving;

    if (!isEditing) {
        return (
            <Button type="button" onClick={toggler}>
                <Pencil className="mr-2 h-4 w-4" />
                Edit Contact
            </Button>
        );
    }

    return (
        <Button type="submit" disabled={disabled}>
            {disabled ? (isCreating ? 'Creating...' : 'Saving...') : (isCreating ? 'Create Contact' : 'Save Changes')}
        </Button>
    );
}

function formatDate(date: Date | string | null | undefined) {
    if (!date) return '';
    try {
        return new Date(date).toISOString().split('T')[0];
    } catch (e) {
        return '';
    }
}

export function ContactForm({ initialMode = 'create', contact: initialContact, locationId, onSuccess, additionalTabs, additionalTabContent, editActionsMenuItems, additionalTabCount = 0, leadSources = [], isOutlookConnected = false, initialData, onContactSaved, skipRouterRefresh = false, onTabChange, onShellReady }: ContactFormProps) {
    // For initialization, merge passed contact with initialData (prefill)
    const baseContact = { ...initialData, ...initialContact } as ContactData | undefined;

    const router = useRouter();
    const [managerOpen, setManagerOpen] = useState(false);
    const [outlookOpen, setOutlookOpen] = useState(false);
    const [isSavingContactType, setIsSavingContactType] = useState(false);
    const [isSavingIdentity, setIsSavingIdentity] = useState(false);
    const [isOpeningConversation, startConversationTransition] = useTransition();
    const [conversationError, setConversationError] = useState<string | null>(null);
    const [contactPatch, setContactPatch] = useState<Partial<ContactData>>({});
    const [formRenderKey, setFormRenderKey] = useState(0);
    const [activeTab, setActiveTab] = useState<string>('details');
    const contact = baseContact ? ({ ...baseContact, ...contactPatch } as ContactData) : undefined;
    const [isEditing, setIsEditing] = useState(initialMode !== 'view');
    const [preferredLangSelection, setPreferredLangSelection] = useState<string>(
        contact?.preferredLang || REPLY_LANGUAGE_AUTO_VALUE
    );
    const [syncMeta, setSyncMeta] = useState<{
        googleContactId?: string | null;
        lastGoogleSync?: Date | null;
        googleContactUpdatedAt?: Date | null;
        error?: string | null;
    }>({
        googleContactId: contact?.googleContactId,
        lastGoogleSync: contact?.lastGoogleSync,
        error: contact?.error
    });

    useEffect(() => {
        setSyncMeta({
            googleContactId: contact?.googleContactId,
            lastGoogleSync: contact?.lastGoogleSync,
            googleContactUpdatedAt: undefined,
            error: contact?.error
        });
    }, [contact?.id, contact?.googleContactId, contact?.lastGoogleSync, contact?.error]);

    useEffect(() => {
        setContactPatch({});
        setFormRenderKey(0);
        setActiveTab('details');
        setIsEditing(initialMode !== 'view');
    }, [initialContact?.id, initialMode]);

    useEffect(() => {
        setPreferredLangSelection(contact?.preferredLang || REPLY_LANGUAGE_AUTO_VALUE);
    }, [contact?.id, contact?.preferredLang, formRenderKey]);

    const isCreating = initialMode === 'create';
    const latestConversation = contact?.conversations?.[0];
    const hasConversation = !!latestConversation?.id;
    const canStartConversation = canStartContactConversation(contact);

    const getConversationHref = useCallback((conversationId: string) => {
        const params = new URLSearchParams({ id: conversationId });

        if (latestConversation?.deletedAt) {
            params.set('view', 'trash');
        } else if (latestConversation?.archivedAt) {
            params.set('view', 'archived');
        }

        return `/admin/conversations?${params.toString()}`;
    }, [latestConversation?.archivedAt, latestConversation?.deletedAt]);

    const openDuplicateContact = (contactId: string) => {
        if (isCreating && onSuccess) onSuccess();
        router.push(`/admin/contacts/${contactId}/edit`);
    };

    // ... (rest of hook calls)

    const action = isCreating ? createContact : updateContact;
    const [state, formAction] = useActionState(action, {
        message: '',
        errors: {},
        success: false,
    });
    const { toast } = useToast();
    const [isPending, startTransition] = useTransition();
    const onSuccessRef = useRef(onSuccess);
    const onContactSavedRef = useRef(onContactSaved);
    const lastHandledStateRef = useRef<typeof state | null>(null);
    const refreshRoute = useCallback(() => {
        if (skipRouterRefresh) return;
        router.refresh();
    }, [router, skipRouterRefresh]);

    useEffect(() => {
        onSuccessRef.current = onSuccess;
    }, [onSuccess]);

    useEffect(() => {
        onContactSavedRef.current = onContactSaved;
    }, [onContactSaved]);

    useEffect(() => {
        onTabChange?.(activeTab);
    }, [activeTab, onTabChange]);

    useEffect(() => {
        if (!contact?.id) return;
        const rafId = requestAnimationFrame(() => onShellReady?.());
        return () => cancelAnimationFrame(rafId);
    }, [contact?.id, onShellReady]);

    const toggleEdit = (e?: React.MouseEvent) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        if (isCreating) return;
        setIsEditing(!isEditing);
    };

    const handleConversationClick = () => {
        if (!contact?.id) return;
        setConversationError(null);

        if (hasConversation && latestConversation?.id) {
            router.push(getConversationHref(latestConversation.id));
            return;
        }

        if (!canStartConversation || isOpeningConversation) return;

        startConversationTransition(async () => {
            const res = await openOrStartConversationForContact(contact.id);
            if (res?.success && res.conversationId) {
                router.push(`/admin/conversations?id=${encodeURIComponent(res.conversationId)}`);
                router.refresh();
                return;
            }

            setConversationError(res?.error || 'Failed to open conversation');
        });
    };

    // Determine initial contact type from existing data or default
    const initialContactType = isKnownContactType(contact?.contactType)
        ? contact.contactType
        : DEFAULT_CONTACT_TYPE;

    // Contact Type State
    const [contactType, setContactType] = useState<ContactType>(initialContactType);

    useEffect(() => {
        setContactType(initialContactType);
    }, [contact?.id, initialContactType]);

    // ...

    const effectiveContactType = isEditing ? contactType : initialContactType;
    const realm = useCrmRealm();
    const vocabulary = useCrmVocabulary();
    const currentConfig = contactTypeConfigForApp(realm, effectiveContactType);
    const contactTypes = realm === "substo" ? [...new Set<ContactType>([...SUBSTO_CONTACT_TYPES, effectiveContactType])] : CONTACT_TYPES;
    const entityError = state.errors?.entityIds?.[0] || state.errors?.entityId?.[0];

    // Entity Assignment State
    const [entityType, setEntityType] = useState<'property' | 'company'>('property');
    const [properties, setProperties] = useState<{ id: string; title: string; reference: string | null }[]>([]);
    const [companies, setCompanies] = useState<{ id: string; name: string }[]>([]);
    const [users, setUsers] = useState<{ id: string; name: string | null; email: string }[]>([]);
    const [loadingData, setLoadingData] = useState(false);
    const [selectedPropertyId, setSelectedPropertyId] = useState<string>('');
    const [selectedPropertyIds, setSelectedPropertyIds] = useState<string[]>([]); // For multi-property (Owner)
    const [selectedCompanyId, setSelectedCompanyId] = useState<string>('');

    // Properties Tab State
    const [interestedProperties, setInterestedProperties] = useState<string[]>(contact?.propertiesInterested || []);
    const [inspectedProperties, setInspectedProperties] = useState<string[]>(contact?.propertiesInspected || []);
    const [emailedProperties, setEmailedProperties] = useState<string[]>(contact?.propertiesEmailed || []);
    const [matchedProperties, setMatchedProperties] = useState<string[]>(contact?.propertiesMatched || []);

    // Location Filter State - parse from contact if available
    const parseLocations = () => {
        const initialDistricts: string[] = [];
        const initialAreas: string[] = [];
        if (contact?.requirementPropertyLocations && Array.isArray(contact.requirementPropertyLocations)) {
            contact.requirementPropertyLocations.forEach(loc => {
                const isDistrict = PROPERTY_LOCATIONS.some(d => d.district_key === loc);
                if (isDistrict) {
                    initialDistricts.push(loc);
                } else {
                    initialAreas.push(loc);
                }
            });
        }
        return { initialDistricts, initialAreas };
    };

    const { initialDistricts, initialAreas } = parseLocations();
    const [selectedDistricts, setSelectedDistricts] = useState<string[]>(initialDistricts);
    const [selectedAreas, setSelectedAreas] = useState<string[]>(initialAreas);

    const handleLocationChange = (districts: string[], areas: string[]) => {
        setSelectedDistricts(districts);
        setSelectedAreas(areas);
    };

    const hasPrefilledRoles = useRef(false);

    useEffect(() => {
        hasPrefilledRoles.current = false;
    }, [contact?.id]);

    useEffect(() => {
        if (!contact || hasPrefilledRoles.current) return;
        const impliedRole = currentConfig.impliedRole?.toLowerCase();
        if (!impliedRole || currentConfig.entityType !== 'property') {
            hasPrefilledRoles.current = true;
            return;
        }

        const rolePropertyIds = (contact.propertyRoles || [])
            .filter((role) => (role.role || '').toLowerCase() === impliedRole)
            .map((role) => role.propertyId)
            .filter((id): id is string => Boolean(id));

        if (currentConfig.multiEntity) {
            setSelectedPropertyIds(rolePropertyIds);
        } else {
            setSelectedPropertyId(rolePropertyIds[0] || '');
        }

        hasPrefilledRoles.current = true;
    }, [contact, currentConfig]);

    const handleDeleteRole = async (roleId: string, type: 'property' | 'company') => {
        startTransition(async () => {
            const result = await deleteContactRole(roleId, type);
            if (result.success) {
                toast({
                    title: 'Success',
                    description: result.message,
                });
                refreshRoute(); // Refresh data without closing dialog (unlike onSubmit)
            } else {
                toast({
                    title: 'Error',
                    description: result.message,
                    variant: 'destructive',
                });
            }
        });
    };

    // Handle success/error state changes
    useEffect(() => {
        if (lastHandledStateRef.current === state) return;
        lastHandledStateRef.current = state;

        if (state.success) {
            // Reset form state if creating
            if (isCreating) {
                setSelectedPropertyId('');
                setSelectedCompanyId('');
                setInterestedProperties([]);
                setInspectedProperties([]);
                setEmailedProperties([]);
                setMatchedProperties([]);
                setSelectedDistricts([]);
                setSelectedAreas([]);
                setPreferredLangSelection(REPLY_LANGUAGE_AUTO_VALUE);
                if (onSuccessRef.current) onSuccessRef.current();
            } else {
                const savedIdentityPatch: ContactIdentityPatch | null = state.contact?.id ? {
                    id: state.contact.id,
                    name: state.contact.name ?? null,
                    email: state.contact.email ?? null,
                    phone: state.contact.phone ?? null,
                    firstName: state.contact.firstName ?? null,
                    lastName: state.contact.lastName ?? null,
                    preferredLang: state.contact.preferredLang ?? null,
                    contactType: state.contact.contactType ?? null,
                } : null;

                if (savedIdentityPatch) {
                    setContactPatch((prev) => ({ ...prev, ...savedIdentityPatch }));
                    setFormRenderKey((prev) => prev + 1);
                    onContactSavedRef.current?.(savedIdentityPatch);
                }

                // If editing, just toggle back to view mode + refresh
                setIsEditing(false);
                refreshRoute();
                if (onSuccessRef.current) onSuccessRef.current();
            }

            toast({
                title: 'Success',
                description: isCreating ? 'Contact created successfully.' : 'Contact updated successfully.',
            });

        } else if (state.message && !state.success) {
            toast({
                title: 'Error',
                description: state.message,
                variant: 'destructive',
            });
        }
    }, [state, toast, isCreating, refreshRoute]);

    // Auto-Heal Broken Links (Client Side to prevent render loops)
    const [hasAttemptedHeal, setHasAttemptedHeal] = useState(false);

    useEffect(() => {
        if (!contact || !contact.id || !contact.error || hasAttemptedHeal) return;

        if (contact.error.includes('Link broken') || contact.error.includes('not found')) {
            console.log('[Auto-Heal] broken link detected. Attempting recovery...');
            setHasAttemptedHeal(true); // Prevent infinite loops

            verifyAndHealContact(contact.id, contact.error).then(() => {
                refreshRoute(); // Refresh to clear error if fixed
            });
        }
    }, [contact, hasAttemptedHeal, refreshRoute]);

    // Fetch data when form is rendered
    const hasPropertiesTab = currentConfig.visibleTabs.includes('properties');
    const needsProperties = currentConfig.entityType === 'property' || currentConfig.entityType === 'either' || hasPropertiesTab;
    const needsCompanies = currentConfig.entityType === 'company' || currentConfig.entityType === 'either';

    useEffect(() => {
        const shouldLoadSelectData = isEditing
            || activeTab === 'details'
            || activeTab === 'properties'
            || activeTab === 'matching';
        if (!shouldLoadSelectData) return;
        if (users.length > 0 && (!needsProperties || properties.length > 0) && (!needsCompanies || companies.length > 0)) return;

        let cancelled = false;
        let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
        let idleHandle: number | null = null;

        const loadSelectData = () => {
            if (cancelled) return;
            setLoadingData(true);
            const promises: Promise<any>[] = [
                users.length > 0 ? Promise.resolve(users) : getUsersForSelect(locationId),
            ];
            if (needsProperties) {
                promises.push(properties.length > 0 ? Promise.resolve(properties) : getPropertiesForSelect(locationId));
            }
            if (needsCompanies) {
                promises.push(companies.length > 0 ? Promise.resolve(companies) : getCompaniesForSelect(locationId));
            }

            Promise.all(promises).then((results) => {
                if (cancelled) return;
                setUsers(results[0]);
                let idx = 1;
                if (needsProperties) setProperties(results[idx++] || []);
                if (needsCompanies) setCompanies(results[idx++] || []);
            }).finally(() => {
                if (!cancelled) setLoadingData(false);
            });
        };

        if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
            idleHandle = (window as any).requestIdleCallback(loadSelectData, { timeout: 600 });
        } else {
            timeoutHandle = setTimeout(loadSelectData, 120);
        }

        return () => {
            cancelled = true;
            if (timeoutHandle) clearTimeout(timeoutHandle);
            if (idleHandle !== null && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
                (window as any).cancelIdleCallback(idleHandle);
            }
        };
    }, [
        activeTab,
        companies.length,
        isEditing,
        locationId,
        needsCompanies,
        needsProperties,
        properties.length,
        users.length,
    ]);

    // leadSources are passed as props

    const districts = ["Any District", "Paphos", "Nicosia", "Famagusta", "Limassol", "Larnaca"];
    const replyLanguageOptions = [
        { value: REPLY_LANGUAGE_AUTO_VALUE, label: "Auto (use conversation language)" },
        ...REPLY_LANGUAGE_OPTIONS,
    ];
    const knownLanguageLabels = (contact?.languageProfiles || [])
        .map((entry) => getReplyLanguageLabel(entry.language) || entry.language)
        .filter(Boolean)
        .join(', ');

    const normalizeSubmittedScalar = (value: FormDataEntryValue | null | undefined) => String(value || '').trim();
    const normalizeContactScalar = (value: unknown) => String(value || '').trim();
    const normalizeReplyLanguageScalar = (value: unknown) => {
        const normalized = String(value || '').trim();
        return normalized === REPLY_LANGUAGE_AUTO_VALUE ? '' : normalized;
    };
    const normalizeNullableIdentityScalar = (value: unknown) => {
        const normalized = String(value || '').trim();
        return normalized || null;
    };
    const identityFastPathFields = new Set([
        'name',
        'email',
        'phone',
        'firstName',
        'lastName',
        'preferredLang',
        'contactType',
    ]);
    const nonIdentityFastPathFields = [
        'dateOfBirth',
        'tags',
        'message',
        'address1',
        'city',
        'state',
        'postalCode',
        'country',
        'roleType',
        'entityId',
        'entityIds',
        'roleName',
        'leadGoal',
        'leadPriority',
        'leadStage',
        'leadSource',
        'leadNextAction',
        'leadFollowUpDate',
        'leadAssignedToAgent',
        'leadOtherDetails',
        'requirementStatus',
        'requirementDistrict',
        'requirementBedrooms',
        'requirementMinPrice',
        'requirementMaxPrice',
        'requirementCondition',
        'requirementPropertyTypes',
        'requirementPropertyLocations',
        'requirementOtherDetails',
        'matchingPropertiesToMatch',
        'matchingEmailMatchedProperties',
        'matchingNotificationFrequency',
        'matchingLastMatchDate',
        'propertiesInterested',
        'propertiesInspected',
        'propertiesEmailed',
        'propertiesMatched',
        'propertyWonValue',
        'wonCommission',
        'propertyWonReference',
        'propertyWonDate',
    ] as const;
    const nonIdentityFastPathDefaults: Partial<Record<typeof nonIdentityFastPathFields[number], string>> = {
        leadPriority: 'Medium',
        leadStage: 'Unassigned',
        requirementStatus: 'For Sale',
        requirementDistrict: 'Any District',
        requirementBedrooms: 'Any Bedrooms',
        requirementMinPrice: 'Any',
        requirementMaxPrice: 'Any',
        requirementCondition: 'Any Condition',
        matchingPropertiesToMatch: 'Updated and New',
        matchingEmailMatchedProperties: 'Yes - Automatic',
        matchingNotificationFrequency: 'Weekly',
    };
    const jsonArrayFastPathFields = new Set([
        'entityIds',
        'requirementPropertyTypes',
        'requirementPropertyLocations',
        'propertiesInterested',
        'propertiesInspected',
        'propertiesEmailed',
        'propertiesMatched',
    ]);

    const normalizeArrayComparable = (value: unknown) => {
        if (Array.isArray(value)) return [...value].map(String).map((item) => item.trim()).filter(Boolean).sort().join('|');
        const raw = String(value || '').trim();
        if (!raw) return '';
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) return normalizeArrayComparable(parsed);
        } catch {
            // Fall through to comma parsing.
        }
        return raw.split(',').map((item) => item.trim()).filter(Boolean).sort().join('|');
    };

    const normalizeNonIdentityFastPathValue = (
        field: typeof nonIdentityFastPathFields[number],
        value: unknown,
        source: 'form' | 'contact'
    ) => {
        if (field === 'tags' || jsonArrayFastPathFields.has(field)) return normalizeArrayComparable(value);
        if (field.endsWith('Date') || field === 'dateOfBirth') return formatDate(value as any);

        const normalized = String(value || '').trim();
        if (normalized) return normalized;
        if (source === 'contact') return nonIdentityFastPathDefaults[field] || '';
        return normalized;
    };

    const formCanUseIdentityFastPath = (formData: FormData) => {
        if (!contact || isCreating || !skipRouterRefresh) return false;
        if (!normalizeSubmittedScalar(formData.get('name'))) return false;

        for (const field of nonIdentityFastPathFields) {
            if (!formData.has(field)) continue;
            const currentValue = field === 'message'
                ? contact.leadOtherDetails ?? contact.notes
                : contact[field as keyof ContactData];
            if (
                normalizeNonIdentityFastPathValue(field, formData.get(field), 'form')
                !== normalizeNonIdentityFastPathValue(field, currentValue, 'contact')
            ) {
                return false;
            }
        }

        for (const key of Array.from(formData.keys())) {
            if (key === 'locationId' || key === 'contactId') continue;
            if (identityFastPathFields.has(key)) continue;
            if (nonIdentityFastPathFields.includes(key as any)) continue;
            return false;
        }

        return true;
    };

    const buildIdentityPatchFromForm = (formData: FormData): ContactIdentityPatch | null => {
        if (!contact) return null;
        const patch: ContactIdentityPatch = { id: contact.id };

        if (formData.has('name')) patch.name = normalizeSubmittedScalar(formData.get('name')) || 'Unknown Contact';
        if (formData.has('email')) patch.email = normalizeNullableIdentityScalar(formData.get('email'));
        if (formData.has('phone')) patch.phone = normalizeNullableIdentityScalar(formData.get('phone'));
        if (formData.has('firstName')) patch.firstName = normalizeNullableIdentityScalar(formData.get('firstName'));
        if (formData.has('lastName')) patch.lastName = normalizeNullableIdentityScalar(formData.get('lastName'));
        if (formData.has('preferredLang')) {
            const preferredLang = normalizeReplyLanguageScalar(formData.get('preferredLang'));
            patch.preferredLang = preferredLang || null;
        }
        if (formData.has('contactType')) patch.contactType = normalizeNullableIdentityScalar(formData.get('contactType'));

        return patch;
    };

    const buildCurrentIdentityPatch = (): ContactIdentityPatch | null => {
        if (!contact) return null;
        return {
            id: contact.id,
            name: contact.name ?? null,
            email: contact.email ?? null,
            phone: contact.phone ?? null,
            firstName: contact.firstName ?? null,
            lastName: contact.lastName ?? null,
            preferredLang: contact.preferredLang ?? null,
            contactType: contact.contactType ?? null,
        };
    };

    const formMatchesCurrentContactExceptType = (formData: FormData) => {
        if (!contact || isCreating) return false;

        const submittedType = normalizeSubmittedScalar(formData.get('contactType'));
        if (!submittedType || submittedType === normalizeContactScalar(contact.contactType || DEFAULT_CONTACT_TYPE)) return false;
        if (normalizeSubmittedScalar(formData.get('entityId')) || normalizeSubmittedScalar(formData.get('entityIds'))) return false;

        const scalarFields: Array<keyof ContactData> = [
            'name',
            'email',
            'phone',
            'firstName',
            'lastName',
            'dateOfBirth',
            'tags',
            'message' as keyof ContactData,
            'address1',
            'city',
            'state',
            'postalCode',
            'country',
        ];

        const scalarFieldsMatch = scalarFields.every((field) => (
            normalizeSubmittedScalar(formData.get(String(field))) === normalizeContactScalar(contact[field])
        ));
        if (!scalarFieldsMatch) return false;

        return normalizeReplyLanguageScalar(formData.get('preferredLang')) === normalizeReplyLanguageScalar(contact.preferredLang);
    };

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        if (!contact || isCreating || isSavingContactType || isSavingIdentity) return;

        const formData = new FormData(event.currentTarget);
        if (formCanUseIdentityFastPath(formData)) {
            const optimisticPatch = buildIdentityPatchFromForm(formData);
            const rollbackPatch = buildCurrentIdentityPatch();
            if (!optimisticPatch) return;

            event.preventDefault();
            setIsSavingIdentity(true);
            setContactPatch((prev) => ({ ...prev, ...optimisticPatch }));
            setFormRenderKey((prev) => prev + 1);
            onContactSavedRef.current?.(optimisticPatch);
            setIsEditing(false);
            onSuccessRef.current?.();
            toast({
                title: 'Saved',
                description: 'Contact updated.',
            });

            startTransition(async () => {
                try {
                    const result = await updateContactIdentityAction(contact.id, optimisticPatch as Parameters<typeof updateContactIdentityAction>[1]);
                    if (!result.success) {
                        if (rollbackPatch) {
                            setContactPatch((prev) => ({ ...prev, ...rollbackPatch }));
                            onContactSavedRef.current?.(rollbackPatch);
                        }
                        setIsEditing(true);
                        toast({
                            title: 'Error',
                            description: result.error || 'Failed to update contact.',
                            variant: 'destructive',
                        });
                        return;
                    }

                    if (result.contact) {
                        const savedIdentityPatch: ContactIdentityPatch = {
                            id: result.contact.id,
                            name: result.contact.name ?? null,
                            email: result.contact.email ?? null,
                            phone: result.contact.phone ?? null,
                            firstName: result.contact.firstName ?? null,
                            lastName: result.contact.lastName ?? null,
                            preferredLang: result.contact.preferredLang ?? null,
                            contactType: result.contact.contactType ?? null,
                        };
                        setContactPatch((prev) => ({ ...prev, ...savedIdentityPatch }));
                        onContactSavedRef.current?.(savedIdentityPatch);
                    }
                } catch (error) {
                    console.error('[ContactForm] Failed to update contact identity:', error);
                    if (rollbackPatch) {
                        setContactPatch((prev) => ({ ...prev, ...rollbackPatch }));
                        onContactSavedRef.current?.(rollbackPatch);
                    }
                    setIsEditing(true);
                    toast({
                        title: 'Error',
                        description: 'Failed to update contact.',
                        variant: 'destructive',
                    });
                } finally {
                    setIsSavingIdentity(false);
                }
            });
            return;
        }

        if (!formMatchesCurrentContactExceptType(formData)) return;

        event.preventDefault();
        const nextContactType = normalizeSubmittedScalar(formData.get('contactType')) as ContactType;

        startTransition(async () => {
            setIsSavingContactType(true);
            try {
                const result = await updateContactTypeAction(contact.id, nextContactType);
                if (!result.success) {
                    toast({
                        title: 'Error',
                        description: result.error || 'Failed to update contact type.',
                        variant: 'destructive',
                    });
                    return;
                }

                const savedContact = result.contact;
                const savedIdentityPatch: ContactIdentityPatch = {
                    id: savedContact.id,
                    name: savedContact.name ?? null,
                    email: savedContact.email ?? null,
                    phone: savedContact.phone ?? null,
                    firstName: savedContact.firstName ?? null,
                    lastName: savedContact.lastName ?? null,
                    preferredLang: savedContact.preferredLang ?? null,
                    contactType: savedContact.contactType ?? null,
                };

                setContactPatch((prev) => ({ ...prev, ...savedIdentityPatch }));
                setFormRenderKey((prev) => prev + 1);
                onContactSavedRef.current?.(savedIdentityPatch);
                setIsEditing(false);
                refreshRoute();
                onSuccessRef.current?.();
                toast({
                    title: 'Success',
                    description: 'Contact type updated successfully.',
                });
            } catch (error) {
                console.error('[ContactForm] Failed to update contact type:', error);
                toast({
                    title: 'Error',
                    description: 'Failed to update contact type.',
                    variant: 'destructive',
                });
            } finally {
                setIsSavingContactType(false);
            }
        });
    };

    return (
        <form action={formAction} onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <input type="hidden" name="locationId" value={locationId} />
            {contact && <input type="hidden" name="contactId" value={contact.id} />}
            <input type="hidden" name="contactType" value={effectiveContactType} />

            <div className={`min-h-0 flex-1 overflow-y-auto px-1 py-2 ${!isEditing ? 'bg-muted/10' : ''}`}>

                {/* SYNC ERROR BANNER */}
                {contact?.error && (
                    <div className="fm-panel fm-panel--danger mb-4" role="alert">
                        <strong className="font-bold block">Sync Issue Detected</strong>
                        <span className="block sm:inline text-sm">{contact.error}</span>
                        <p className="text-xs mt-1">Please try saving this contact to re-attempt synchronization.</p>
                    </div>
                )}

                {/* AI Analyzer moved to Conversations > AI Coordinator Panel */}

                {/* Contact Type Selector */}
                <RenderField label="Contact type" value={currentConfig.label} isEditing={isEditing} className="mb-4">
                    <div className="mb-4 p-3 bg-muted/50 rounded-lg border">
                        <Select value={contactType} onValueChange={(v) => setContactType(v as ContactType)}>
                            <SelectTrigger className="w-full" aria-label="Contact type">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {contactTypes.map((type) => (
                                    <SelectItem key={type} value={type}>
                                        <div className="flex flex-col">
                                            <span>{crmContactTypeLabel(realm, type)}</span>
                                        </div>
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground mt-1">{currentConfig.description}</p>
                    </div>
                </RenderField>

                <Tabs
                    key={formRenderKey}
                    value={activeTab}
                    onValueChange={setActiveTab}
                    className="w-full"
                >
                    <TabsList className={contactTabListClass}>
                        {currentConfig.visibleTabs.includes('details') && (
                            <TabsTrigger value="details" className={contactTabTriggerClass}>Details</TabsTrigger>
                        )}
                        {currentConfig.visibleTabs.includes('requirements') && (
                            <TabsTrigger value="requirements" className={contactTabTriggerClass}>Requirements</TabsTrigger>
                        )}
                        {currentConfig.visibleTabs.includes('matching') && (
                            <TabsTrigger value="matching" className={contactTabTriggerClass}>Matching</TabsTrigger>
                        )}
                        {currentConfig.visibleTabs.includes('properties') && (
                            <TabsTrigger value="properties" className={contactTabTriggerClass}>Properties</TabsTrigger>
                        )}
                        {additionalTabs}
                    </TabsList>

                    {/* Details Tab */}
                    <TabsContent value="details" forceMount={true} className="space-y-4 pt-4 data-[state=inactive]:hidden">
                        {/* Basic Info */}
                        {/* Basic Info */}
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <RenderField label="Full name" value={contact?.name} isEditing={isEditing} fieldId="name">
                                <Input id="name" name="name" required placeholder="Full name" defaultValue={contact?.name || ''} />
                                {state.errors?.name && <p className="fm-note">{state.errors.name.join(', ')}</p>}
                            </RenderField>
                            <RenderField label="Email" value={contact?.email} isEditing={isEditing} fieldId="email">
                                <Input id="email" name="email" type="email" placeholder="email@example.com" defaultValue={contact?.email || ''} />
                                {state.errors?.email && <p className="fm-note">{state.errors.email.join(', ')}</p>}
                            </RenderField>
                            <RenderField label="Phone" value={contact?.phone} isEditing={isEditing} fieldId="phone">
                                <Input id="phone" name="phone" type="tel" placeholder="+123..." defaultValue={contact?.phone || ''} />
                                {state.errors?.phone && <p className="fm-note">{state.errors.phone.join(', ')}</p>}
                                {state.duplicateContact && state.errors?.phone && (
                                    <div className="fm-panel mt-2">
                                        <p>
                                            This phone is already used by{' '}
                                            <span className="font-medium">
                                                {state.duplicateContact.name || 'an existing contact'}
                                            </span>
                                            {state.duplicateContact.phone ? ` (${state.duplicateContact.phone})` : ''}.
                                        </p>
                                        <div className="mt-2">
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                onClick={() => openDuplicateContact(state.duplicateContact!.id)}
                                            >
                                                Open Existing Contact
                                            </Button>
                                        </div>
                                    </div>
                                )}
                            </RenderField>
                            <RenderField label="Date of birth" value={contact?.dateOfBirth ? formatDate(contact?.dateOfBirth) : null} isEditing={isEditing} fieldId="dateOfBirth">
                                <Input id="dateOfBirth" name="dateOfBirth" type="date" defaultValue={formatDate(contact?.dateOfBirth)} />
                            </RenderField>
                        </div>

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <RenderField label="First name" value={contact?.firstName} isEditing={isEditing} fieldId="firstName">
                                <Input id="firstName" name="firstName" placeholder="First name" defaultValue={contact?.firstName || ''} />
                            </RenderField>
                            <RenderField label="Last name" value={contact?.lastName} isEditing={isEditing} fieldId="lastName">
                                <Input id="lastName" name="lastName" placeholder="Last name" defaultValue={contact?.lastName || ''} />
                            </RenderField>
                        </div>

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <RenderField label="Tags" value={contact?.tags?.join(', ')} isEditing={isEditing} fieldId="tags">
                                <Input id="tags" name="tags" placeholder="Tag1, Tag2 (comma separated)" defaultValue={contact?.tags?.join(', ') || ''} />
                            </RenderField>
                            <RenderField
                                label="Preferred outbound language"
                                value={contact?.preferredLang
                                    ? getReplyLanguageLabel(contact?.preferredLang)
                                    : "Auto (use conversation language)"}
                                isEditing={isEditing}
                            >
                                <SearchableSelect
                                    name="preferredLang"
                                    options={replyLanguageOptions}
                                    value={preferredLangSelection}
                                    onChange={(value) => setPreferredLangSelection(value || REPLY_LANGUAGE_AUTO_VALUE)}
                                    placeholder="Auto (use conversation language)"
                                    searchPlaceholder="Search language..."
                                    emptyMessage="No language found."
                                />
                            </RenderField>
                        </div>

                        {knownLanguageLabels && (
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <RenderField
                                    label="Known languages"
                                    value={knownLanguageLabels}
                                    isEditing={false}
                                >
                                    <span />
                                </RenderField>
                            </div>
                        )}

                        {/* Address Section */}
                        <div className="border-t border-form-line pt-4 mt-2">
                            <h3 className="mb-2 text-sm font-semibold text-form-ink">Address</h3>
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <RenderField label="Address line 1" value={contact?.address1} isEditing={isEditing} fieldId="address1">
                                    <Input id="address1" name="address1" placeholder="Street address" defaultValue={contact?.address1 || ''} />
                                </RenderField>
                                <RenderField label="City" value={contact?.city} isEditing={isEditing} fieldId="city">
                                    <Input id="city" name="city" placeholder="City" defaultValue={contact?.city || ''} />
                                </RenderField>
                                <RenderField label="State or region" value={contact?.state} isEditing={isEditing} fieldId="state">
                                    <Input id="state" name="state" placeholder="State" defaultValue={contact?.state || ''} />
                                </RenderField>
                                <RenderField label="Postal code" value={contact?.postalCode} isEditing={isEditing} fieldId="postalCode">
                                    <Input id="postalCode" name="postalCode" placeholder="Postal code" defaultValue={contact?.postalCode || ''} />
                                </RenderField>
                                <RenderField label="Country" value={contact?.country} isEditing={isEditing} fieldId="country">
                                    <Input id="country" name="country" placeholder="Country" defaultValue={contact?.country || ''} />
                                </RenderField>
                            </div>
                        </div>

                        {/* Lead Fields (conditional) */}
                        {currentConfig.showLeadFields && (
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <RenderField label="AI score" value={contact?.leadScore !== undefined && contact?.leadScore !== null ? <div className="flex items-center gap-2"><LeadScoreBadge score={contact.leadScore} />{contact.qualificationStage && <span className="text-xs uppercase text-muted-foreground">{contact.qualificationStage.replace('_', ' ')}</span>}</div> : null} isEditing={isEditing}>
                                    <div className="flex items-center h-10 px-3 py-2 border rounded-md bg-muted/30 gap-2">
                                        <LeadScoreBadge score={contact?.leadScore || 0} />
                                        <span className="text-xs text-muted-foreground font-medium uppercase">
                                            {contact?.qualificationStage ? contact.qualificationStage.replace('_', ' ') : 'NOT SCORED'}
                                        </span>
                                    </div>
                                    <input type="hidden" name="leadScore" value={contact?.leadScore || 0} />
                                </RenderField>
                                <RenderField label="Goal" value={crmGoalLabel(realm, contact?.leadGoal)} isEditing={isEditing}>
                                    <Select name="leadGoal" defaultValue={contact?.leadGoal || undefined}>
                                        <SelectTrigger aria-label="Goal">
                                            <SelectValue placeholder="Select goal" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {crmGoalValues(realm, contact?.leadGoal).map(o => (
                                                <SelectItem key={o} value={o}>{crmGoalLabel(realm, o)}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </RenderField>
                                <RenderField label="Priority" value={contact?.leadPriority} isEditing={isEditing}>
                                    <Select name="leadPriority" defaultValue={contact?.leadPriority || "Medium"}>
                                        <SelectTrigger aria-label="Priority">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {LEAD_PRIORITIES.map(o => (
                                                <SelectItem key={o} value={o}>{o}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </RenderField>
                                <RenderField label="Stage" value={crmStageLabel(realm, contact?.leadStage || "Unassigned")} isEditing={isEditing}>
                                    <Select name="leadStage" defaultValue={contact?.leadStage || "Unassigned"}>
                                        <SelectTrigger aria-label="Stage">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {LEAD_STAGES.map(o => (
                                                <SelectItem key={o} value={o}>{crmStageLabel(realm, o)}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </RenderField>
                                <RenderField label="Source" value={contact?.leadSource} isEditing={isEditing}>
                                    <Select name="leadSource" defaultValue={contact?.leadSource || undefined}>
                                        <SelectTrigger aria-label="Source">
                                            <SelectValue placeholder="Select source" />
                                        </SelectTrigger>
                                        <SelectContent className="max-h-[200px]">
                                            {leadSources.map(o => (
                                                <SelectItem key={o} value={o}>{o}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </RenderField>
                                <RenderField label={vocabulary.assignedPerson} value={contact?.assignedUserId ? (users.find(u => u.id === contact.assignedUserId)?.name || contact.assignedUserId) : null} isEditing={isEditing}>
                                    <Select name="leadAssignedToAgent" defaultValue={contact?.assignedUserId || undefined}>
                                        <SelectTrigger aria-label={vocabulary.assignedPerson}><SelectValue placeholder={vocabulary.selectPerson} /></SelectTrigger>
                                        <SelectContent>
                                            {users.map(u => (
                                                <SelectItem key={u.id} value={u.id}>{u.name || u.email}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </RenderField>
                                <RenderField label="Next action" value={contact?.leadNextAction} isEditing={isEditing} fieldId="leadNextAction">
                                    <Input id="leadNextAction" name="leadNextAction" defaultValue={contact?.leadNextAction || ''} />
                                </RenderField>
                                <RenderField label="Follow-up date" value={contact?.leadFollowUpDate ? formatDate(contact?.leadFollowUpDate) : null} isEditing={isEditing} fieldId="leadFollowUpDate">
                                    <Input id="leadFollowUpDate" name="leadFollowUpDate" type="date" defaultValue={formatDate(contact?.leadFollowUpDate)} />
                                </RenderField>
                                <div className="sm:col-span-2">
                                    <RenderField label="Other lead details" value={contact?.leadOtherDetails ?? contact?.notes} isEditing={isEditing} fieldId="leadOtherDetails">
                                        <Textarea
                                            id="leadOtherDetails"
                                            name="leadOtherDetails"
                                            placeholder="Add any other lead details…"
                                            defaultValue={contact?.leadOtherDetails ?? contact?.notes ?? ''}
                                        />
                                    </RenderField>
                                </div>
                            </div>
                        )}


                        {/* Roles Display */}
                        {contact && (
                            <div className="border-t border-form-line pt-4 mt-2">
                                <h3 className="mb-2 text-sm font-semibold text-form-ink">Roles and associations</h3>
                                {(!contact.propertyRoles?.length && !contact.companyRoles?.length) ? (
                                    <p className="text-sm text-muted-foreground">No roles assigned.</p>
                                ) : (
                                    <div className="space-y-2">
                                        {contact.propertyRoles?.map((role) => (
                                            <div key={role.id} className="text-sm flex justify-between items-center fm-panel">
                                                <span><span className="font-medium">{role.role}</span> at {role.property.reference || role.property.title}</span>
                                                {isEditing && (
                                                    <Button type="button" variant="ghost" size="icon" className="h-9 w-9 hover:text-destructive" onClick={() => handleDeleteRole(role.id, 'property')} aria-label={`Remove ${role.role} property association`}>
                                                        <X className="h-4 w-4" />
                                                    </Button>
                                                )}
                                            </div>
                                        ))}
                                        {contact.companyRoles?.map((role) => (
                                            <div key={role.id} className="text-sm flex justify-between items-center fm-panel">
                                                <span><span className="font-medium">{role.role}</span> at {role.company.name}</span>
                                                {isEditing && (
                                                    <Button type="button" variant="ghost" size="icon" className="h-9 w-9 hover:text-destructive" onClick={() => handleDeleteRole(role.id, 'company')} aria-label={`Remove ${role.role} company association`}>
                                                        <X className="h-4 w-4" />
                                                    </Button>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Entity Assignment - Based on Contact Type */}
                        {isEditing && currentConfig.entityType !== 'none' && (
                            <div className="border-t border-form-line pt-4 mt-2 space-y-4">
                                <Label className="text-sm font-medium">
                                    {currentConfig.entityLabel || 'Assign to'}
                                    {currentConfig.entityRequired && <span className="text-[var(--form-danger)] ml-1" aria-hidden="true">*</span>}
                                </Label>
                                {entityError && (
                                    <p className="fm-note">{entityError}</p>
                                )}

                                {/* Hidden inputs for form submission */}
                                <input type="hidden" name="roleName" value={currentConfig.impliedRole || ''} />
                                {currentConfig.multiEntity ? (
                                    <input type="hidden" name="entityIds" value={JSON.stringify(selectedPropertyIds)} />
                                ) : (
                                    <input
                                        type="hidden"
                                        name="entityId"
                                        value={entityType === 'property' ? selectedPropertyId : selectedCompanyId}
                                    />
                                )}

                                {currentConfig.entityType === 'either' && (
                                    <RadioGroup
                                        value={entityType}
                                        onValueChange={(v) => setEntityType(v as 'property' | 'company')}
                                        className="flex space-x-4 mb-2"
                                    >
                                        <div className="flex items-center space-x-2">
                                            <RadioGroupItem value="property" id="entity-property" />
                                            <Label htmlFor="entity-property">Property</Label>
                                        </div>
                                        <div className="flex items-center space-x-2">
                                            <RadioGroupItem value="company" id="entity-company" />
                                            <Label htmlFor="entity-company">Company</Label>
                                        </div>
                                    </RadioGroup>
                                )}

                                {(currentConfig.entityType === 'property' || (currentConfig.entityType === 'either' && entityType === 'property')) && (
                                    <div className="space-y-2">
                                        <input type="hidden" name="roleType" value="property" />
                                        {currentConfig.multiEntity ? (
                                            <MultiPropertySelect
                                                name="_propertySelector"
                                                options={properties.map(p => ({ value: p.id, label: p.reference || p.title }))}
                                                value={selectedPropertyIds}
                                                onChange={setSelectedPropertyIds}
                                                placeholder={loadingData ? "Loading…" : "Search and select properties…"}
                                                disabled={loadingData}
                                            />
                                        ) : (
                                            <SearchableSelect
                                                name="_propertySelector"
                                                value={selectedPropertyId}
                                                onChange={setSelectedPropertyId}
                                                options={properties.map(p => ({ value: p.id, label: p.reference || p.title }))}
                                                placeholder={loadingData ? "Loading…" : "Search properties…"}
                                                searchPlaceholder="Search by reference..."
                                                disabled={loadingData}
                                            />
                                        )}
                                    </div>
                                )}

                                {(currentConfig.entityType === 'company' || (currentConfig.entityType === 'either' && entityType === 'company')) && (
                                    <div className="space-y-2">
                                        <input type="hidden" name="roleType" value="company" />
                                        <SearchableSelect
                                            name="_companySelector"
                                            value={selectedCompanyId}
                                            onChange={setSelectedCompanyId}
                                            options={companies.map(c => ({ value: c.id, label: c.name }))}
                                            placeholder={loadingData ? "Loading…" : "Search companies…"}
                                            searchPlaceholder="Search by name..."
                                            disabled={loadingData}
                                        />
                                    </div>
                                )}
                            </div>
                        )}
                    </TabsContent>

                    {/* Requirements Tab */}
                    {currentConfig.visibleTabs.includes('requirements') && (
                        <TabsContent value="requirements" forceMount={true} className="space-y-4 pt-4 data-[state=inactive]:hidden">
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <RenderField label="Requirement status" value={contact?.requirementStatus} isEditing={isEditing}>
                                    <Select name="requirementStatus" defaultValue={contact?.requirementStatus || "For Sale"}>
                                        <SelectTrigger aria-label="Requirement status"><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            {REQUIREMENT_STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                                        </SelectContent>
                                    </Select>
                                </RenderField>
                                <RenderField label="District" value={contact?.requirementDistrict} isEditing={isEditing}>
                                    <Select name="requirementDistrict" defaultValue={contact?.requirementDistrict || "Any District"}>
                                        <SelectTrigger aria-label="District"><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            {districts.map(d => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                                        </SelectContent>
                                    </Select>
                                </RenderField>
                                <RenderField label="Bedrooms" value={contact?.requirementBedrooms} isEditing={isEditing}>
                                    <Select name="requirementBedrooms" defaultValue={contact?.requirementBedrooms || "Any Bedrooms"}>
                                        <SelectTrigger aria-label="Bedrooms"><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            {["Any Bedrooms", "1+ Bedrooms", "2+ Bedrooms", "3+ Bedrooms", "4+ Bedrooms", "5+ Bedrooms"].map(b => (
                                                <SelectItem key={b} value={b}>{b}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </RenderField>
                                <RenderField label="Condition" value={contact?.requirementCondition} isEditing={isEditing}>
                                    <Select name="requirementCondition" defaultValue={contact?.requirementCondition || "Any Condition"}>
                                        <SelectTrigger aria-label="Condition"><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            {REQUIREMENT_CONDITIONS.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                                        </SelectContent>
                                    </Select>
                                </RenderField>
                                <RenderField label="Minimum price" value={getRequirementPriceValue(contact?.requirementMinPrice)} isEditing={isEditing}>
                                    <Select name="requirementMinPrice" defaultValue={getRequirementPriceValue(contact?.requirementMinPrice)}>
                                        <SelectTrigger aria-label="Minimum price"><SelectValue /></SelectTrigger>
                                        <SelectContent className="max-h-[200px]">
                                            {REQUIREMENT_PRICE_SELECT_OPTIONS.map(p => (
                                                <SelectItem key={p} value={p}>{p}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </RenderField>
                                <RenderField label="Maximum price" value={getRequirementPriceValue(contact?.requirementMaxPrice)} isEditing={isEditing}>
                                    <Select name="requirementMaxPrice" defaultValue={getRequirementPriceValue(contact?.requirementMaxPrice)}>
                                        <SelectTrigger aria-label="Maximum price"><SelectValue /></SelectTrigger>
                                        <SelectContent className="max-h-[200px]">
                                            {REQUIREMENT_PRICE_SELECT_OPTIONS.map(p => (
                                                <SelectItem key={p} value={p}>{p}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </RenderField>
                            </div>

                            <RenderField label="Property types" value={contact?.requirementPropertyTypes?.length ? contact?.requirementPropertyTypes.join(', ') : null} isEditing={isEditing}>
                                <ContactPropertyTypeSelector name="requirementPropertyTypes" defaultValue={contact?.requirementPropertyTypes} />
                            </RenderField>
                            <RenderField label="Locations" value={contact?.requirementPropertyLocations?.length ? contact?.requirementPropertyLocations.join(', ') : null} isEditing={isEditing}>
                                <input
                                    type="hidden"
                                    name="requirementPropertyLocations"
                                    value={JSON.stringify([...selectedDistricts, ...selectedAreas])}
                                />
                                <LocationFilter
                                    selectedDistricts={selectedDistricts}
                                    selectedAreas={selectedAreas}
                                    onChange={handleLocationChange}
                                    modal={true}
                                />
                            </RenderField>
                            <div className="sm:col-span-2">
                                <RenderField label="Other requirement details" value={contact?.requirementOtherDetails} isEditing={isEditing} fieldId="requirementOtherDetails">
                                    <Textarea id="requirementOtherDetails" name="requirementOtherDetails" placeholder="Add other specific requirements…" defaultValue={contact?.requirementOtherDetails || ''} />
                                </RenderField>
                            </div>
                        </TabsContent>
                    )}

                    {/* Matching Tab */}
                    {currentConfig.visibleTabs.includes('matching') && (
                        <TabsContent value="matching" forceMount={true} className="space-y-4 pt-4 data-[state=inactive]:hidden">
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <RenderField label="Properties to match" value={contact?.matchingPropertiesToMatch} isEditing={isEditing}>
                                    <Select name="matchingPropertiesToMatch" defaultValue={contact?.matchingPropertiesToMatch || "Updated and New"}>
                                        <SelectTrigger aria-label="Properties to match"><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            {["None", "New Only", "Updated and New"].map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                                        </SelectContent>
                                    </Select>
                                </RenderField>
                                <RenderField label="Email matched properties" value={contact?.matchingEmailMatchedProperties} isEditing={isEditing}>
                                    <Select name="matchingEmailMatchedProperties" defaultValue={contact?.matchingEmailMatchedProperties || "Yes - Automatic"}>
                                        <SelectTrigger aria-label="Email matched properties"><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            {["No - Manual", "Yes - Automatic", "No - Client Unsubscribed"].map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                                        </SelectContent>
                                    </Select>
                                </RenderField>
                                <RenderField label="Frequency" value={contact?.matchingNotificationFrequency} isEditing={isEditing}>
                                    <Select name="matchingNotificationFrequency" defaultValue={contact?.matchingNotificationFrequency || "Weekly"}>
                                        <SelectTrigger aria-label="Matching notification frequency"><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            {["Daily", "Weekly", "Bi Weekly", "Monthly"].map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                                        </SelectContent>
                                    </Select>
                                </RenderField>
                                <RenderField label="Last match date" value={contact?.matchingLastMatchDate ? formatDate(contact?.matchingLastMatchDate) : null} isEditing={isEditing} fieldId="matchingLastMatchDate">
                                    <Input id="matchingLastMatchDate" name="matchingLastMatchDate" type="date" defaultValue={formatDate(contact?.matchingLastMatchDate)} />
                                </RenderField>
                            </div>
                        </TabsContent>
                    )}

                    {/* Properties Tab */}
                    {currentConfig.visibleTabs.includes('properties') && (
                        <TabsContent value="properties" forceMount={true} className="space-y-4 pt-4 data-[state=inactive]:hidden">
                            <div className="grid gap-4">
                                <RenderField label="Interested properties" value={
                                    interestedProperties.length > 0 ? (
                                        <ul className="list-disc pl-5 mt-1">
                                            {interestedProperties.map(id => {
                                                const p = properties.find(prop => prop.id === id);
                                                return <li key={id}>{p ? (p.reference || p.title) : 'Unknown Property'}</li>
                                            })}
                                        </ul>
                                    ) : null
                                } isEditing={isEditing} className="w-full">
                                    <MultiPropertySelect
                                        name="propertiesInterested"
                                        options={properties.map(p => ({ value: p.id, label: p.reference || p.title }))}
                                        value={interestedProperties}
                                        onChange={setInterestedProperties}
                                        placeholder={loadingData ? "Loading…" : "Search and select properties…"}
                                        disabled={loadingData}
                                    />
                                </RenderField>
                                <RenderField label="Inspected properties" value={
                                    inspectedProperties.length > 0 ? (
                                        <ul className="list-disc pl-5 mt-1">
                                            {inspectedProperties.map(id => {
                                                const p = properties.find(prop => prop.id === id);
                                                return <li key={id}>{p ? (p.reference || p.title) : 'Unknown Property'}</li>
                                            })}
                                        </ul>
                                    ) : null
                                } isEditing={isEditing} className="w-full">
                                    <MultiPropertySelect
                                        name="propertiesInspected"
                                        options={properties.map(p => ({ value: p.id, label: p.reference || p.title }))}
                                        value={inspectedProperties}
                                        onChange={setInspectedProperties}
                                        placeholder="Search and select properties…"
                                        disabled={loadingData}
                                    />
                                </RenderField>
                                <RenderField label="Properties emailed" value={
                                    emailedProperties.length > 0 ? (
                                        <ul className="list-disc pl-5 mt-1">
                                            {emailedProperties.map(id => {
                                                const p = properties.find(prop => prop.id === id);
                                                return <li key={id}>{p ? (p.reference || p.title) : 'Unknown Property'}</li>
                                            })}
                                        </ul>
                                    ) : null
                                } isEditing={isEditing} className="w-full">
                                    <MultiPropertySelect
                                        name="propertiesEmailed"
                                        options={properties.map(p => ({ value: p.id, label: p.reference || p.title }))}
                                        value={emailedProperties}
                                        onChange={setEmailedProperties}
                                        placeholder="Search and select properties…"
                                        disabled={loadingData}
                                    />
                                </RenderField>
                                <RenderField label="Properties matched" value={
                                    matchedProperties.length > 0 ? (
                                        <ul className="list-disc pl-5 mt-1">
                                            {matchedProperties.map(id => {
                                                const p = properties.find(prop => prop.id === id);
                                                return <li key={id}>{p ? (p.reference || p.title) : 'Unknown Property'}</li>
                                            })}
                                        </ul>
                                    ) : null
                                } isEditing={isEditing} className="w-full">
                                    <MultiPropertySelect
                                        name="propertiesMatched"
                                        options={properties.map(p => ({ value: p.id, label: p.reference || p.title }))}
                                        value={matchedProperties}
                                        onChange={setMatchedProperties}
                                        placeholder="Search and select properties…"
                                        disabled={loadingData}
                                    />
                                </RenderField>
                            </div>

                            {/* Property Won - Only shown if contact exists */}
                            {(contact) && (
                                <div className="border-t border-form-line pt-4">
                                    <h3 className="mb-2 text-sm font-semibold text-form-ink">Property won</h3>
                                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                        <RenderField label="Property won reference" value={contact.propertyWonReference} isEditing={isEditing} fieldId="propertyWonReference">
                                            <Input id="propertyWonReference" name="propertyWonReference" defaultValue={contact.propertyWonReference || ''} />
                                        </RenderField>
                                        <RenderField label="Won date" value={contact.propertyWonDate ? formatDate(contact.propertyWonDate) : null} isEditing={isEditing} fieldId="propertyWonDate">
                                            <Input id="propertyWonDate" name="propertyWonDate" type="date" defaultValue={formatDate(contact.propertyWonDate)} />
                                        </RenderField>
                                        <RenderField label="Won value" value={contact.propertyWonValue} isEditing={isEditing} fieldId="propertyWonValue">
                                            <Input id="propertyWonValue" name="propertyWonValue" type="number" defaultValue={contact.propertyWonValue || ''} />
                                        </RenderField>
                                        <RenderField label="Commission" value={contact.wonCommission} isEditing={isEditing} fieldId="wonCommission">
                                            <Input id="wonCommission" name="wonCommission" type="number" defaultValue={contact.wonCommission || ''} />
                                        </RenderField>
                                    </div>
                                </div>
                            )}
                        </TabsContent>
                    )}

                    {typeof additionalTabContent === 'function' ? additionalTabContent(isEditing) : additionalTabContent}
                </Tabs>
            </div>

            <div className={`shrink-0 border-t pt-3 flex flex-col gap-3 pb-[max(env(safe-area-inset-bottom),0px)] sm:flex-row sm:items-center sm:justify-between sm:pt-4 ${!isEditing ? 'bg-background p-2' : ''}`}>
                <div className="flex flex-wrap gap-2">
                    {isEditing ? (
                        <>
                            {contact && !isCreating && (
                                <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                        <Button type="button" variant="outline" size="sm">
                                            Actions
                                        </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="start" className="w-52">
                                        <DropdownMenuItem onSelect={() => setManagerOpen(true)}>
                                            <RefreshCw className="mr-2 h-4 w-4" />
                                            Manage Sync
                                        </DropdownMenuItem>
                                        {contact.email && isOutlookConnected && (
                                            <DropdownMenuItem onSelect={() => setOutlookOpen(true)}>
                                                <Mail className="mr-2 h-4 w-4" />
                                                Outlook Emails
                                            </DropdownMenuItem>
                                        )}
                                        {editActionsMenuItems ? (
                                            <>
                                                <DropdownMenuSeparator />
                                                {editActionsMenuItems}
                                            </>
                                        ) : null}
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            )}
                        </>
                    ) : (
                        <div className="flex flex-wrap gap-2">
                            {/* Manage Sync Button (Only in View Mode) */}
                            {contact && !isCreating && (
                                <>
                                    <div className="flex flex-col items-start gap-1">
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            onClick={handleConversationClick}
                                            disabled={isOpeningConversation || (!hasConversation && !canStartConversation)}
                                        >
                                            {hasConversation ? (
                                                <>
                                                    <MessageCircle className="mr-2 h-4 w-4" />
                                                    Messages
                                                </>
                                            ) : (
                                                <>
                                                    <MessageCirclePlus className="mr-2 h-4 w-4" />
                                                    {isOpeningConversation ? 'Opening...' : 'Send Message'}
                                                </>
                                            )}
                                        </Button>
                                        {conversationError ? (
                                            <p className="fm-note" role="alert">{conversationError}</p>
                                        ) : !hasConversation && !canStartConversation ? (
                                            <p className="text-xs text-muted-foreground">No phone or email to start a conversation</p>
                                        ) : null}
                                    </div>
                                    <Button type="button" variant="outline" size="sm" onClick={() => setManagerOpen(true)}>
                                        <RefreshCw className="mr-2 h-4 w-4" />
                                        Manage Sync
                                    </Button>
                                    {contact.email && isOutlookConnected && (
                                        <Button type="button" variant="outline" size="sm" onClick={() => setOutlookOpen(true)}>
                                            <Mail className="mr-2 h-4 w-4" />
                                            Outlook Emails
                                        </Button>
                                    )}
                                </>
                            )}
                        </div>
                    )}
                </div>
                <div className="flex justify-end">
                    <SubmitButton isEditing={isEditing} isCreating={isCreating} toggler={toggleEdit} saving={isSavingContactType || isSavingIdentity} />
                </div>
            </div>

            {contact && (
                <GoogleSyncManager
                    contact={{ ...contact, ...syncMeta }}
                    open={managerOpen}
                    onOpenChange={setManagerOpen}
                    skipRevalidateOnSuccess={true}
                    onSyncStateChange={(next) => {
                        const { contactPatch: nextContactPatch, ...nextSyncMeta } = next;
                        setSyncMeta((prev) => ({ ...prev, ...nextSyncMeta }));
                        if (nextContactPatch && Object.keys(nextContactPatch).length > 0) {
                            setContactPatch((prev) => ({ ...prev, ...nextContactPatch }));
                            setFormRenderKey((prev) => prev + 1);
                        }
                    }}
                />
            )}

            {contact && contact.email && (
                <OutlookSyncManager
                    contactEmail={contact.email}
                    contactName={contact.name || 'Contact'}
                    open={outlookOpen}
                    onOpenChange={setOutlookOpen}
                />
            )}
        </form >
    );
}
