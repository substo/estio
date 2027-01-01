'use server';

import { getRequestAuthRealm } from "@/lib/auth/request-realm";
import { assertCrmActionAllowed, assertGenericContactInput } from "@/lib/auth/crm-action-guard";

import { z } from 'zod';
import db from '@/lib/db';
import { hasGoogleTokens } from "@/lib/google/credentials";
import { revalidatePath, revalidateTag } from 'next/cache';
import { auth } from '@clerk/nextjs/server';
import { after } from 'next/server';
import { verifyUserHasAccessToLocation } from '@/lib/auth/permissions';
import {
  LEAD_GOALS, LEAD_PRIORITIES, LEAD_STAGES, LEAD_SOURCES,
  REQUIREMENT_STATUSES, REQUIREMENT_CONDITIONS, CONTACT_TYPES, CONTACT_TYPE_CONFIG, contactTypeConfigForApp, type ContactType
} from '@/app/(main)/admin/contacts/_components/contact-types';
import { enqueueContactSync } from '@/lib/contacts/sync-engine';
import { Prisma } from '@prisma/client';
import { getLocationContext } from '@/lib/auth/location-context';
import { seedConversationFromContactLeadText } from '@/lib/conversations/bootstrap';
import {
  mergeConversationIntoTarget,
  type ConversationMergeEffects,
} from '@/lib/conversations/merge';
import {
  buildMergeAuditSummary,
  buildMergeContactPreview,
  buildPreservedSourceHistoryRows,
  buildSourceContactMergeSnapshot,
  findMergeTargetForSource,
  prepareContactMergeFillData,
  splitContactMergeFillDataForSourceDelete,
  transferContactCompanyRoles,
  transferContactPropertyRoles,
  type MergeContactFieldChoices,
  type MergeContactPreview,
} from '@/lib/contacts/merge';
import { normalizeReplyLanguage } from '@/lib/ai/reply-language-options';
import { upsertContactLanguageEvidence } from '@/lib/conversations/language-profile';
import {
  normalizeIanaTimeZoneOrThrow,
  parseViewingDateTimeInput,
  ViewingDateTimeValidationError,
} from '@/lib/viewings/datetime';
import {
  generateViewingReminderDraft,
  getViewingReminderContext,
  queueDefaultViewingLeadReminders,
  type ViewingReminderAudience,
} from '@/lib/viewings/reminders';
import {
  canStartContactConversation,
  resolveContactConversationStartMessageType,
} from '@/lib/contacts/conversation-start';
import {
  withChangedProfileVerificationInvalidation,
  withProfileVerificationInvalidation,
} from '@/lib/contacts/profile-verification';
import {
  findContactsByPhoneDigitsBatchWithFallback,
  findContactsByPhoneDigitsWithFallback,
  phoneDigitsLikelyMatch,
} from '@/lib/contacts/phone-lookup';
import {
  deleteManualActivityEntry as deleteManualActivityEntryRow,
  updateManualActivityEntry as updateManualActivityEntryRow,
} from '@/lib/contacts/manual-activity-entries';
import { publishConversationRealtimeEvent } from '@/lib/realtime/conversation-events';
import {
  buildContactVisibilityWhere,
  buildContactManageWhere,
  canAssignContactTo,
  canManageContact,
  getActiveContactsAccess,
  validateContactRelationships,
  type ContactRelationshipRepository,
} from '@/lib/contacts/active-location-access';

const contactRelationshipRepository: ContactRelationshipRepository = {
  async findPropertyIds(locationId, ids) {
    const rows = await db.property.findMany({
      where: { id: { in: ids }, locationId },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  },
  async findCompanyIds(locationId, ids) {
    const rows = await db.company.findMany({
      where: { id: { in: ids }, locationId },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  },
  async findUserIds(locationId, ids) {
    const rows = await db.user.findMany({
      where: {
        id: { in: ids },
        locations: { some: { id: locationId } },
        locationRoles: { some: { locationId } },
      },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  },
};

async function resolvePreferredChannelTypeForPhone(
  _location: unknown,
  phone: string | null | undefined
): Promise<'TYPE_WHATSAPP' | 'TYPE_SMS'> {
  const rawDigits = String(phone || '').replace(/\D/g, '');
  return rawDigits.length >= 7 ? 'TYPE_WHATSAPP' : 'TYPE_SMS';
}

// --- Helpers & Zod Transforms ---



/**
 * Normalizes phone numbers but preserves asterisks for masked numbers.
 * Allowed characters: digits, +, *, #, whitespace
 */
function normalizePhone(phone: string | null | undefined) {
  if (!phone) return null;
  // Allow digits, +, *, #
  let cleaned = phone.replace(/[^\d+*#]/g, '').trim();
  // Handle 00 prefix -> +
  if (cleaned.startsWith('00')) cleaned = '+' + cleaned.substring(2);
  return cleaned;
}

function parseDate(dateStr: string | null | undefined): Date | null {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? null : d;
}

function parseArray(input: string | null | undefined): string[] {
  if (!input) return [];
  try {
    const parsed = JSON.parse(input);
    if (Array.isArray(parsed)) return parsed;
    return [String(parsed)];
  } catch (e) {
    // Fallback: split by comma if JSON parsing fails
    return input.split(',').map(s => s.trim()).filter(s => s.length > 0);
  }
}

function parsePreferredLanguage(input: string | null | undefined): string | null {
  const raw = String(input || '').trim();
  if (!raw || raw.toLowerCase() === 'auto') return null;

  const normalized = normalizeReplyLanguage(raw);
  return normalized || null;
}

async function upsertManualContactLanguage(
  tx: any,
  contactId: string,
  locationId: string,
  language: string | null | undefined
) {
  await upsertContactLanguageEvidence({
    client: tx,
    contactId,
    locationId,
    language,
    confidence: 1,
    source: 'manual',
  });
}

// --- Helpers & Zod Transforms ---

function normalizeForDiff(val: any) {
  if (val === null || val === undefined || val === '') return null;
  if (val === '[]' || (Array.isArray(val) && val.length === 0)) return null; // Treat empty array/stringified empty array as null for diffing
  if (Array.isArray(val)) {
    // Sort array for consistent comparison
    return [...val].sort();
  }
  return val;
}

function areValuesEqual(a: any, b: any) {
  const normA = normalizeForDiff(a);
  const normB = normalizeForDiff(b);
  return JSON.stringify(normA) === JSON.stringify(normB);
}

function getEntityRequirementError(
  data: ValidatedContactData,
  existingContactType?: string | null,
  realm: import("@/lib/auth/auth-realm").AuthRealm = "estio"
): { field: 'entityId' | 'entityIds'; message: string } | null {
  const resolvedType = (data.contactType || existingContactType || 'Lead') as ContactType;
  const config = CONTACT_TYPES.includes(resolvedType) ? contactTypeConfigForApp(realm, resolvedType) : null;
  if (!config || !config.entityRequired) return null;

  const hasEntityId = !!data.entityId;
  const hasEntityIds = Array.isArray(data.entityIds) && data.entityIds.length > 0;

  if (config.entityType === 'property') {
    if (config.multiEntity) {
      if (!hasEntityIds && !hasEntityId) {
        return { field: 'entityIds', message: 'Select at least one property.' };
      }
    } else if (!hasEntityId) {
      return { field: 'entityId', message: 'Select a property.' };
    }
  } else if (config.entityType === 'company') {
    if (!hasEntityId) {
      return { field: 'entityId', message: 'Select a company.' };
    }
  } else if (config.entityType === 'either') {
    if (!hasEntityId && !hasEntityIds) {
      return { field: 'entityId', message: 'Select a property or company.' };
    }
  }

  return null;
}

function hasStrongLeadIntentSignal(value: { leadGoal?: unknown } | null | undefined): boolean {
  return LEAD_GOALS.includes(String(value?.leadGoal || '') as any);
}

function shouldPreserveLeadTypeAgainstGenericContactDowngrade(
  currentContact: { contactType?: string | null; leadGoal?: unknown } | null | undefined,
  nextContactInput: { contactType?: string | null; leadGoal?: unknown }
): boolean {
  return currentContact?.contactType === 'Lead'
    && nextContactInput.contactType === 'Contact'
    && (hasStrongLeadIntentSignal(currentContact) || hasStrongLeadIntentSignal(nextContactInput));
}

function preserveLeadTypeAgainstGenericContactDowngrade<T extends { contactType?: string | null; leadGoal?: unknown }>(
  currentContact: { contactType?: string | null; leadGoal?: unknown } | null | undefined,
  nextContactInput: T
): T {
  if (!shouldPreserveLeadTypeAgainstGenericContactDowngrade(currentContact, nextContactInput)) {
    return nextContactInput;
  }

  return {
    ...nextContactInput,
    contactType: 'Lead',
  };
}

async function enrichChangesWithReadableValues(changes: { field: string; old: any; new: any }[]) {
  const propertyIds = new Set<string>();
  const userIds = new Set<string>();

  const propertyFields = ['propertiesInterested', 'propertiesInspected', 'propertiesEmailed', 'propertiesMatched', 'entityIds'];

  for (const change of changes) {
    if (propertyFields.includes(change.field)) {
      const collect = (val: any) => {
        if (Array.isArray(val)) val.forEach(v => propertyIds.add(String(v)));
        else if (val) propertyIds.add(String(val));
      };
      collect(change.old);
      collect(change.new);
    }
    if (change.field === 'leadAssignedToAgent' || change.field === 'userId') {
      if (change.old) userIds.add(String(change.old));
      if (change.new) userIds.add(String(change.new));
    }
    if (change.field === 'propertyWonReference') {
      // Already readable, no op
    }
  }

  const properties = propertyIds.size > 0
    ? await db.property.findMany({ where: { id: { in: Array.from(propertyIds) } }, select: { id: true, reference: true, title: true } })
    : [];

  const users = userIds.size > 0
    ? await db.user.findMany({ where: { id: { in: Array.from(userIds) } }, select: { id: true, name: true, email: true } })
    : [];

  const propMap = new Map(properties.map(p => [p.id, p.reference || p.title || 'Unknown']));
  const userMap = new Map(users.map(u => [u.id, u.name || u.email || 'Unknown']));

  for (const change of changes) {
    if (propertyFields.includes(change.field)) {
      const mapVal = (val: any) => {
        if (Array.isArray(val)) return val.map(id => propMap.get(String(id)) || id);
        if (val) return propMap.get(String(val)) || val;
        return val;
      };
      change.old = mapVal(change.old);
      change.new = mapVal(change.new);
    }
    if (change.field === 'leadAssignedToAgent' || change.field === 'userId') {
      if (change.old) change.old = userMap.get(String(change.old)) || change.old;
      if (change.new) change.new = userMap.get(String(change.new)) || change.new;
    }
  }
}

// --- Schemas ---

const createContactSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  email: z.string().regex(/^[\w\-\.\+=]+@[\w\-\.]+\.[a-zA-Z]{2,}$/, 'Invalid email address').optional().or(z.literal('')),
  phone: z.string().optional().transform(normalizePhone),
  locationId: z.string().min(1, 'Location ID is required'),
  message: z.string().optional(),
  preferredLang: z.string().optional().transform((value, ctx) => {
    const raw = String(value || '').trim();
    if (!raw || raw.toLowerCase() === 'auto') return null;
    const normalized = parsePreferredLanguage(raw);
    if (!normalized) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Invalid preferred language code',
      });
      return z.NEVER;
    }
    return normalized;
  }),
  contactType: z.enum(CONTACT_TYPES).optional().default('Lead'),

  // Enhanced Demographics
  dateOfBirth: z.string().optional().transform(parseDate),
  tags: z.string().optional().transform(parseArray),

  // Address
  address1: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  country: z.string().optional(),

  // Role Data
  roleType: z.enum(['property', 'company']).optional(),
  entityId: z.string().optional(),
  entityIds: z.string().optional().transform(parseArray), // For Multi-Property
  roleName: z.string().optional(),

  // Lead Details
  leadGoal: z.enum(LEAD_GOALS).optional(),
  leadPriority: z.enum(LEAD_PRIORITIES).optional().default('Medium'),
  leadStage: z.enum(LEAD_STAGES).optional().default('Unassigned'),
  leadSource: z.string().optional(),
  leadNextAction: z.string().optional(),
  leadFollowUpDate: z.string().optional().transform(parseDate),
  leadAssignedToAgent: z.string().optional(),
  leadOtherDetails: z.string().optional(),

  // Requirements
  requirementStatus: z.enum(REQUIREMENT_STATUSES).optional().default('For Sale'),
  requirementDistrict: z.string().optional().default('Any District'),
  requirementBedrooms: z.string().optional().default('Any Bedrooms'),
  requirementMinPrice: z.string().optional().default('Any'),
  requirementMaxPrice: z.string().optional().default('Any'),
  requirementCondition: z.enum(REQUIREMENT_CONDITIONS).optional().default('Any Condition'),
  requirementPropertyTypes: z.string().optional().transform(parseArray),
  requirementPropertyLocations: z.string().optional().transform(parseArray),
  requirementOtherDetails: z.string().optional(),

  // Matching
  matchingPropertiesToMatch: z.string().optional().default('Updated and New'),
  matchingEmailMatchedProperties: z.string().optional().default('Yes - Automatic'),
  matchingNotificationFrequency: z.string().optional().default('Weekly'),
  matchingLastMatchDate: z.string().optional().transform(parseDate),

  // Properties Tab
  propertiesInterested: z.string().optional().transform(parseArray),
  propertiesInspected: z.string().optional().transform(parseArray),
  propertiesEmailed: z.string().optional().transform(parseArray),
  propertiesMatched: z.string().optional().transform(parseArray),

  // Property Won
  propertyWonValue: z.string().transform((val) => (val ? parseFloat(val) : null)).optional(),
  wonCommission: z.string().transform((val) => (val ? parseFloat(val) : null)).optional(),
  propertyWonReference: z.string().optional(),
  propertyWonDate: z.string().optional().transform(parseDate),
});

const updateContactSchema = createContactSchema.extend({
  contactId: z.string().min(1, 'Contact ID is required'),
});

type ValidatedContactData = z.infer<typeof createContactSchema>;

const contactIdentityUpdateSchema = z.object({
  name: z.string().min(1, 'Name is required').optional(),
  firstName: z.string().optional().nullable(),
  lastName: z.string().optional().nullable(),
  email: z.string().regex(/^[\w\-\.\+=]+@[\w\-\.]+\.[a-zA-Z]{2,}$/, 'Invalid email address').optional().or(z.literal('')).nullable(),
  phone: z.string().optional().nullable().transform(normalizePhone),
  preferredLang: z.string().optional().nullable().transform((value, ctx) => {
    if (value === undefined) return undefined;
    const raw = String(value || '').trim();
    if (!raw || raw.toLowerCase() === 'auto') return null;
    const normalized = parsePreferredLanguage(raw);
    if (!normalized) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Invalid preferred language code',
      });
      return z.NEVER;
    }
    return normalized;
  }),
  contactType: z.enum(CONTACT_TYPES).optional().nullable(),
});

type ContactIdentityUpdateData = z.infer<typeof contactIdentityUpdateSchema>;

export type CreateContactState = {
  errors?: Record<string, string[] | undefined>;
  message?: string;
  success?: boolean;
  contact?: {
    id: string;
    name: string;
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
    phone?: string | null;
    preferredLang?: string | null;
    message?: string | null;
    contactType?: string | null;
  };
  duplicateContact?: { id: string; name: string | null; email?: string | null; phone?: string | null };
};

function buildDuplicatePhoneState(
  contact: { id: string; name: string | null; email?: string | null; phone?: string | null }
): CreateContactState {
  return {
    errors: { phone: ['A contact with this phone already exists.'] },
    message: 'Phone already exists. Open the existing contact instead.',
    success: false,
    duplicateContact: {
      id: contact.id,
      name: contact.name,
      email: contact.email ?? null,
      phone: contact.phone ?? null,
    },
  };
}

function buildContactIdentityPatch(contact: {
  id: string;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  preferredLang: string | null;
  contactType: string | null;
}): NonNullable<CreateContactState["contact"]> {
  return {
    id: contact.id,
    name: contact.name || '',
    firstName: contact.firstName || null,
    lastName: contact.lastName || null,
    email: contact.email || null,
    phone: contact.phone || null,
    preferredLang: contact.preferredLang || null,
    contactType: contact.contactType || null,
  };
}

export async function openOrStartConversationForContact(contactId: string, inbox?: {
  locationId: string;
  scope: 'my' | 'location';
}) {
    await assertCrmActionAllowed("contacts/actions.ts", "openOrStartConversationForContact");
  try {
    const access = await getActiveContactsAccess(inbox?.locationId);
    if (!access) return { success: false, error: 'Unauthorized' };
    const location = await db.location.findUnique({ where: { id: access.locationId } });
    if (!location) return { success: false, error: 'Unauthorized' };

    const contact = await db.contact.findFirst({
      where: { id: contactId, ...buildContactManageWhere(access),
        ...(inbox ? buildContactVisibilityWhere(access, inbox.scope) : {}) },
      select: { id: true, phone: true, email: true, name: true, message: true }
    });

    if (!contact) {
      return { success: false, error: 'Contact not found' };
    }

    const existingConversation = await db.conversation.findFirst({
      where: { locationId: location.id, contactId: contact.id },
      select: { id: true, ghlConversationId: true, lastMessageType: true, createdAt: true, archivedAt: true, deletedAt: true }
    });

    if (existingConversation) {
      if (inbox && existingConversation.deletedAt) return { success: false, error: 'Conversation is in Trash' };
      const seedResult = await seedConversationFromContactLeadText({
        conversationId: existingConversation.id,
        contact,
        messageType: existingConversation.lastMessageType || 'TYPE_SMS',
        messageDate: existingConversation.createdAt,
        source: 'contact_bootstrap'
      });
      if (seedResult.seeded) {
        console.log(`[Contacts] Seeded existing conversation ${existingConversation.ghlConversationId} from contact.message`);
      }

      return {
        success: true,
        conversationId: existingConversation.id,
        legacyConversationId: existingConversation.ghlConversationId || null,
        isNew: false,
        archived: !!existingConversation.archivedAt,
      };
    }

    if (!canStartContactConversation(contact)) {
      return { success: false, error: 'Contact has no phone number or email address' };
    }

    const preferredChannelType = await resolveContactConversationStartMessageType(
      contact,
      (phone) => resolvePreferredChannelTypeForPhone(location, phone)
    );
    if (!preferredChannelType) {
      return { success: false, error: 'Contact has no phone number or email address' };
    }

    const conversation = await db.conversation.create({
      data: {
        ghlConversationId: null,
        locationId: location.id,
        contactId: contact.id,
        lastMessageBody: null,
        lastMessageAt: new Date(0),
        lastMessageType: preferredChannelType,
        unreadCount: 0,
        status: 'open'
      },
      select: { id: true, ghlConversationId: true, lastMessageType: true, createdAt: true }
    });

    const messagesImported = 0;

    const seedResult = await seedConversationFromContactLeadText({
      conversationId: conversation.id,
      contact,
      messageType: conversation.lastMessageType || preferredChannelType,
      messageDate: conversation.createdAt,
      source: 'contact_bootstrap'
    });
    if (seedResult.seeded) {
      console.log(`[Contacts] Seeded new conversation ${conversation.id} from contact.message`);
    }

    return {
      success: true,
      conversationId: conversation.id,
      legacyConversationId: conversation.ghlConversationId || null,
      isNew: true,
      messagesImported
    };
  } catch (error: any) {
    // Prisma unique collision is possible on concurrent clicks; return the existing conversation.
    if (String(error?.code) === 'P2002') {
      const access = await getActiveContactsAccess(inbox?.locationId);
      if (access) {
        const existingConversation = await db.conversation.findFirst({
          where: { locationId: access.locationId, contactId, contact: {
            ...buildContactManageWhere(access),
            ...(inbox ? buildContactVisibilityWhere(access, inbox.scope) : {}),
          } },
          select: { id: true, ghlConversationId: true, archivedAt: true, deletedAt: true }
        });
        if (existingConversation) {
          if (inbox && existingConversation.deletedAt) return { success: false, error: 'Conversation is in Trash' };
          return { success: true, archived: !!existingConversation.archivedAt, conversationId: existingConversation.id, legacyConversationId: existingConversation.ghlConversationId || null, isNew: false };
        }
      }
    }
    return { success: false, error: error?.message || 'Failed to open conversation' };
  }
}

// --- Logic Helpers ---

// Prepares the Prisma data object from validated Zod data
function prepareContactInput(data: ValidatedContactData) {
  const preferredLang = data.preferredLang === undefined
    ? undefined
    : parsePreferredLanguage(data.preferredLang);

  return {
    name: data.name,
    firstName: data.firstName,
    lastName: data.lastName,
    email: data.email || null,
    phone: data.phone || null,
    message: data.message,
    preferredLang,
    contactType: data.contactType,

    dateOfBirth: data.dateOfBirth,
    tags: data.tags,
    address1: data.address1,
    city: data.city,
    state: data.state,
    postalCode: data.postalCode,
    country: data.country,

    leadGoal: data.leadGoal,
    leadPriority: data.leadPriority,
    leadStage: data.leadStage,
    leadSource: data.leadSource,
    leadNextAction: data.leadNextAction,
    leadFollowUpDate: data.leadFollowUpDate,
    leadAssignedToAgent: data.leadAssignedToAgent,
    assignedUserId: data.leadAssignedToAgent,
    notes: data.leadOtherDetails ?? undefined,

    requirementStatus: data.requirementStatus,
    requirementDistrict: data.requirementDistrict,
    requirementBedrooms: data.requirementBedrooms,
    requirementMinPrice: data.requirementMinPrice,
    requirementMaxPrice: data.requirementMaxPrice,
    requirementCondition: data.requirementCondition,
    requirementPropertyTypes: data.requirementPropertyTypes,
    requirementPropertyLocations: data.requirementPropertyLocations,
    requirementOtherDetails: data.requirementOtherDetails,

    matchingPropertiesToMatch: data.matchingPropertiesToMatch,
    matchingEmailMatchedProperties: data.matchingEmailMatchedProperties,
    matchingNotificationFrequency: data.matchingNotificationFrequency,
    matchingLastMatchDate: data.matchingLastMatchDate,

    propertiesInterested: data.propertiesInterested,
    propertiesInspected: data.propertiesInspected,
    propertiesEmailed: data.propertiesEmailed,
    propertiesMatched: data.propertiesMatched,

    propertyWonValue: data.propertyWonValue ? Math.round(data.propertyWonValue) : null,
    wonCommission: data.wonCommission ? Math.round(data.wonCommission) : null,
    propertyWonReference: data.propertyWonReference,
    propertyWonDate: data.propertyWonDate,
  };
}

// Handles Role Logic
async function handleContactRoles(tx: any, contactId: string, data: ValidatedContactData) {
  if (!data.roleType || !data.roleName) return;

  // Handle multi-property (entityIds - already parsed array) or single property (entityId)
  let propertyIds: string[] = [];
  if (data.entityIds && data.entityIds.length > 0) {
    propertyIds = data.entityIds;
  } else if (data.entityId) {
    propertyIds = [data.entityId];
  }

  if (data.roleType === 'property' && propertyIds.length > 0) {
    console.log('[handleContactRoles] Adding property roles', { propertyIds, roleName: data.roleName });
    for (const propertyId of propertyIds) {
      await tx.contactPropertyRole.upsert({
        where: {
          contactId_propertyId_role: {
            contactId: contactId,
            propertyId: propertyId,
            role: data.roleName,
          },
        },
        update: {},
        create: {
          contactId: contactId,
          propertyId: propertyId,
          role: data.roleName,
        },
      });
    }
  } else if (data.roleType === 'company' && data.entityId) {
    console.log('[handleContactRoles] Adding company role', { entityId: data.entityId, roleName: data.roleName });
    await tx.contactCompanyRole.upsert({
      where: {
        contactId_companyId_role: {
          contactId: contactId,
          companyId: data.entityId,
          role: data.roleName,
        },
      },
      update: {},
      create: {
        contactId: contactId,
        companyId: data.entityId,
        role: data.roleName,
      },
    });
  }
}

/**
 * Checks if a masked phone number potentially matches an existing number.
 * Returns true if we should flag a warning or error.
 */
async function checkPhoneDuplicate(locationId: string, phone: string | null | undefined, excludeContactId?: string) {
  if (!phone) return null;

  // exact match check first
  const exactMatch = await db.contact.findFirst({
    where: {
      locationId: locationId,
      phone: phone,
      NOT: excludeContactId ? { id: excludeContactId } : undefined
    },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
    }
  });

  if (exactMatch) return { type: 'Exact', contact: exactMatch };

  // If phone has asterisks, skip further checks for now or implement fuzzy logic
  if (phone.includes('*')) {
    // Implement fuzzy logic if needed. 
    // For now, masked numbers are treated as unique unless exact string match.
    // TODO: Advanced fuzzy matching
    return null;
  }

  return null;
}

async function findExistingContactForGoogleImport(
  locationId: string,
  googleData: { phone?: string | null; email?: string | null },
  resourceName: string
) {
  const existingSync = await db.contact.findFirst({
    where: { locationId, googleContactId: resourceName },
    select: { id: true, name: true, email: true, phone: true, googleContactId: true },
  });
  if (existingSync) return existingSync;

  if (googleData.email) {
    const existingEmail = await db.contact.findFirst({
      where: {
        locationId,
        email: { equals: googleData.email, mode: 'insensitive' },
      },
      select: { id: true, name: true, email: true, phone: true, googleContactId: true },
    });
    if (existingEmail) return existingEmail;
  }

  const rawDigits = String(googleData.phone || '').replace(/\D/g, '');
  if (rawDigits.length < 7) return null;

  const searchSuffix = rawDigits.length > 2 ? rawDigits.slice(-2) : rawDigits;
  const candidates = await db.contact.findMany({
    where: {
      locationId,
      phone: { contains: searchSuffix },
    },
    select: { id: true, name: true, email: true, phone: true, googleContactId: true },
  });

  return candidates.find((candidate) => {
    const candidateDigits = String(candidate.phone || '').replace(/\D/g, '');
    return candidateDigits === rawDigits
      || (candidateDigits.endsWith(rawDigits) && rawDigits.length >= 7)
      || (rawDigits.endsWith(candidateDigits) && candidateDigits.length >= 7);
  }) || null;
}

// Logs history to the database
async function logContactHistory(tx: any, contactId: string, userId: string | null, action: string, changes: any = null) {
  try {
    await tx.contactHistory.create({
      data: {
        contactId,
        userId,
        action,
        changes: changes ? (typeof changes === 'string' ? changes : JSON.stringify(changes)) : null,
      }
    });
  } catch (e) {
    console.error('[logContactHistory] Failed to log history:', e);
  }
}



// --- Main Actions ---

export async function createContact(
  prevState: CreateContactState,
  formData: FormData
): Promise<CreateContactState> {
    await assertCrmActionAllowed("contacts/actions.ts", "createContact");
    await assertGenericContactInput(Object.fromEntries(formData.entries()));
  const rawData: Record<string, any> = {};
  formData.forEach((value, key) => { rawData[key] = value; });
  console.log('[createContact] RAW FormData:', rawData);

  const validatedFields = createContactSchema.safeParse({
    name: formData.get('name') || undefined,
    firstName: formData.get('firstName') || undefined,
    lastName: formData.get('lastName') || undefined,
    email: formData.get('email') || '',
    phone: formData.get('phone') || undefined,
    message: formData.get('message') || undefined,
    preferredLang: formData.get('preferredLang') || undefined,
    locationId: formData.get('locationId') || undefined,
    contactType: formData.get('contactType') || undefined,
    roleType: formData.get('roleType') || undefined,
    entityId: formData.get('entityId') || undefined,
    roleName: formData.get('roleName') || undefined,
    entityIds: formData.get('entityIds') || undefined,

    dateOfBirth: formData.get('dateOfBirth') || undefined,
    tags: formData.get('tags') || undefined,
    address1: formData.get('address1') || undefined,
    city: formData.get('city') || undefined,
    state: formData.get('state') || undefined,
    postalCode: formData.get('postalCode') || undefined,
    country: formData.get('country') || undefined,

    leadGoal: formData.get('leadGoal') || undefined,
    leadPriority: formData.get('leadPriority') || undefined,
    leadStage: formData.get('leadStage') || undefined,
    leadSource: formData.get('leadSource') || undefined,
    leadNextAction: formData.get('leadNextAction') || undefined,
    leadFollowUpDate: formData.get('leadFollowUpDate') || undefined,
    leadAssignedToAgent: formData.get('leadAssignedToAgent') || undefined,
    leadOtherDetails: formData.get('leadOtherDetails') as string || undefined,

    requirementStatus: formData.get('requirementStatus') || undefined,
    requirementDistrict: formData.get('requirementDistrict') || undefined,
    requirementBedrooms: formData.get('requirementBedrooms') || undefined,
    requirementMinPrice: formData.get('requirementMinPrice') || undefined,
    requirementMaxPrice: formData.get('requirementMaxPrice') || undefined,
    requirementCondition: formData.get('requirementCondition') || undefined,
    requirementPropertyTypes: formData.get('requirementPropertyTypes') || undefined,
    requirementPropertyLocations: formData.get('requirementPropertyLocations') || undefined,
    requirementOtherDetails: formData.get('requirementOtherDetails') || undefined,

    matchingPropertiesToMatch: formData.get('matchingPropertiesToMatch') || undefined,
    matchingEmailMatchedProperties: formData.get('matchingEmailMatchedProperties') || undefined,
    matchingNotificationFrequency: formData.get('matchingNotificationFrequency') || undefined,
    matchingLastMatchDate: formData.get('matchingLastMatchDate') || undefined,

    propertiesInterested: formData.get('propertiesInterested') || undefined,
    propertiesInspected: formData.get('propertiesInspected') || undefined,
    propertiesEmailed: formData.get('propertiesEmailed') || undefined,
    propertiesMatched: formData.get('propertiesMatched') || undefined,

    propertyWonValue: formData.get('propertyWonValue') || undefined,
    wonCommission: formData.get('wonCommission') || undefined,
    propertyWonReference: formData.get('propertyWonReference') || undefined,
    propertyWonDate: formData.get('propertyWonDate') || undefined,
  });

  if (!validatedFields.success) {
    console.error('[createContact] Validation FAILED:', validatedFields.error.flatten().fieldErrors);
    return {
      errors: validatedFields.error.flatten().fieldErrors,
      message: 'Missing Fields. Failed to Create Contact.',
      success: false,
    };
  }

  const data = validatedFields.data;
  const access = await getActiveContactsAccess(data.locationId);
  if (!access) return { success: false, message: 'Unauthorized: Invalid active location.' };
  const { userId, locationId } = access;
  data.locationId = locationId;
  const assignedUserId = data.leadAssignedToAgent || (access.role === 'MEMBER' ? access.internalUserId : null);
  if (!canAssignContactTo(access, assignedUserId)) {
    return { errors: { leadAssignedToAgent: ['Members may assign contacts only to themselves.'] }, message: 'Invalid contact assignment.', success: false };
  }
  data.leadAssignedToAgent = assignedUserId || undefined;

  const entityError = getEntityRequirementError(data, undefined, await getRequestAuthRealm());
  if (entityError) {
    return {
      errors: { [entityError.field]: [entityError.message] },
      message: entityError.message,
      success: false,
    };
  }

  const relationshipErrors = await validateContactRelationships(contactRelationshipRepository, locationId, data);
  if (relationshipErrors) {
    return { errors: relationshipErrors, message: 'One or more selected relationships are unavailable.', success: false };
  }

  // Resolve internal user ID for history logging
  const dbUser = await db.user.findUnique({ where: { clerkId: userId }, select: { id: true } });
  const internalUserId = dbUser?.id || null;

  try {
    // Check for existing contact if email is provided
    if (data.email) {
      const existingContact = await db.contact.findFirst({
        where: { locationId: data.locationId, email: data.email },
      });
      if (existingContact) {
        return {
          errors: { email: ['A contact with this email already exists.'] },
          message: 'Contact already exists.',
          success: false,
        };
      }
    }

    // Check for existing contact if phone is provided
    if (data.phone) {
      const phoneDuplicate = await checkPhoneDuplicate(data.locationId, data.phone);
      if (phoneDuplicate?.type === 'Exact') {
        const allowed = await db.contact.findFirst({
          where: { id: phoneDuplicate.contact.id, ...buildContactManageWhere(access) }, select: { id: true },
        });
        if (!allowed) return { message: 'A contact with this phone already exists in this location.', success: false };
        return buildDuplicatePhoneState(phoneDuplicate.contact);
      }
    }

    // Transaction to create contact and role
    const contact = await db.$transaction(async (tx) => {
      const contactInput = prepareContactInput(data);
      const contact = await tx.contact.create({
        data: {
          ...contactInput,
          locationId: data.locationId,
          status: 'new', // Default status
        }
      });
      console.log('[createContact] Contact created', contact.id);
      await upsertManualContactLanguage(tx, contact.id, data.locationId, contact.preferredLang);

      await handleContactRoles(tx, contact.id, data);

      // Log Creation
      await logContactHistory(tx, contact.id, internalUserId, 'CREATED');

      await enqueueContactSync(tx as Prisma.TransactionClient, {
        contactId: contact.id,
        locationId: data.locationId,
        operation: 'create',
        payload: { preferredUserId: internalUserId }
      });

      return contact;
    });

    if (contact.leadFollowUpDate) await import("@/lib/access/visit")
      .then(({ savedResult }) => savedResult(contact.locationId))
      .catch(() => console.warn("[Access] Could not record first result"));
    revalidatePath('/admin/contacts');
    return {
      message: 'Contact created successfully.',
      success: true,
      contact: {
        id: contact.id,
        name: contact.name ?? '',
        firstName: contact.firstName ?? null,
        lastName: contact.lastName ?? null,
        email: contact.email,
        phone: contact.phone,
        preferredLang: contact.preferredLang ?? null,
        message: contact.message || null
      },
    };

  } catch (error: any) {
    if (String(error?.code) === 'P2002') {
      const targets = Array.isArray(error?.meta?.target) ? error.meta.target.map(String) : [];

      if (targets.includes('phone') && data.phone) {
        const phoneDuplicate = await checkPhoneDuplicate(data.locationId, data.phone);
        if (phoneDuplicate?.type === 'Exact') {
          const allowed = await db.contact.findFirst({
            where: { id: phoneDuplicate.contact.id, ...buildContactManageWhere(access) }, select: { id: true },
          });
          if (!allowed) return { message: 'A contact with this phone already exists in this location.', success: false };
          return buildDuplicatePhoneState(phoneDuplicate.contact);
        }
      }
    }

    console.error('[createContact] Database Error:', error);
    return {
      message: 'Database Error: Failed to Create Contact.',
      success: false,
    };
  }
}

async function updateContactCore(
  data: ValidatedContactData & { contactId: string },
  userId: string
): Promise<CreateContactState> {
  const t0 = performance.now();
  const timings: Record<string, number> = {};
  let changedFields: string[] = [];
  const mark = (label: string) => {
    timings[label] = Math.round(performance.now() - t0);
  };
  const emitPerf = (outcome: string) => {
    const totalMs = Math.round(performance.now() - t0);
    console.log('[updateContact:perf]', JSON.stringify({
      outcome,
      total_ms: totalMs,
      contactId: data.contactId,
      locationId: data.locationId,
      changedFields,
      timings,
    }));
  };

  const access = await getActiveContactsAccess(data.locationId);
  if (!access || access.userId !== userId) {
    return { success: false, message: 'Contact not found or access denied.' };
  }
  data.locationId = access.locationId;

  // Resolve internal user ID for history logging
  const dbUser = await db.user.findUnique({ where: { clerkId: userId }, select: { id: true } });
  const internalUserId = dbUser?.id || null;
  mark('1_resolveUser');

  // Also verify the contact actually belongs to this location
  const existingContactCheck = await db.contact.findFirst({
    where: { id: data.contactId, ...buildContactManageWhere(access) },
    select: { locationId: true, contactType: true, ghlContactId: true, email: true, phone: true, assignedUserId: true }
  });
  mark('2_existingCheck');

  if (!existingContactCheck || existingContactCheck.locationId !== data.locationId) {
    return { success: false, message: 'Contact not found or access denied.' };
  }
  if (data.leadAssignedToAgent !== undefined && !canAssignContactTo(access, data.leadAssignedToAgent || null)) {
    return { errors: { leadAssignedToAgent: ['Members may assign contacts only to themselves.'] }, message: 'Invalid contact assignment.', success: false };
  }

  const entityError = getEntityRequirementError(data, existingContactCheck.contactType, await getRequestAuthRealm());
  if (entityError) {
    return {
      errors: { [entityError.field]: [entityError.message] },
      message: entityError.message,
      success: false,
    };
  }

  const relationshipErrors = await validateContactRelationships(contactRelationshipRepository, data.locationId, data);
  if (relationshipErrors) {
    return { errors: relationshipErrors, message: 'One or more selected relationships are unavailable.', success: false };
  }

  try {
    // Check for existing contact with same email (excluding current contact)
    const emailChanged = data.email && !areValuesEqual(data.email, existingContactCheck.email);
    if (emailChanged) {
      const existingContact = await db.contact.findFirst({
        where: {
          locationId: data.locationId,
          email: data.email,
          NOT: { id: data.contactId }
        },
      });

      if (existingContact) {
        emitPerf('duplicate_email');
        return {
          errors: { email: ['A contact with this email already exists.'] },
          message: 'Contact with this email already exists.',
          success: false,
        };
      }
    }
    mark('3_emailDupCheck');

    // Check for existing contact with same phone (excluding current contact)
    const phoneChanged = data.phone && !areValuesEqual(data.phone, existingContactCheck.phone);
    if (phoneChanged) {
      const phoneDuplicate = await checkPhoneDuplicate(data.locationId, data.phone, data.contactId);
      if (phoneDuplicate?.type === 'Exact') {
        emitPerf('duplicate_phone');
        return buildDuplicatePhoneState(phoneDuplicate.contact);
      }
    }
    mark('4_phoneDupCheck');

    let savedContactSummary: CreateContactState["contact"] = undefined;

    await db.$transaction(async (tx) => {
      // Fetch current state for diffing
      const currentContact = await tx.contact.findUnique({ where: { id: data.contactId } });
      mark('5_txFetchCurrent');

      const contactInput = preserveLeadTypeAgainstGenericContactDowngrade(
        currentContact,
        prepareContactInput(data)
      );
      const updatedContact = await tx.contact.update({
        where: { id: data.contactId },
        data: withChangedProfileVerificationInvalidation(contactInput, currentContact),
      });
      await upsertManualContactLanguage(tx, updatedContact.id, updatedContact.locationId, updatedContact.preferredLang);
      savedContactSummary = {
        id: updatedContact.id,
        name: updatedContact.name || '',
        firstName: updatedContact.firstName || null,
        lastName: updatedContact.lastName || null,
        email: updatedContact.email || null,
        phone: updatedContact.phone || null,
        preferredLang: updatedContact.preferredLang || null,
        message: updatedContact.message || null,
        contactType: updatedContact.contactType || null,
      };
      mark('6_txUpdate');

      // Calculate Changes
      const changes: { field: string; old: any; new: any }[] = [];
      if (currentContact) {
        // Compare fields in contactInput with currentContact
        for (const key in contactInput) {
          const k = key as keyof typeof contactInput;
          const newVal = contactInput[k];
          const oldVal = currentContact[k as keyof typeof currentContact];

          // Enhanced equality check to skip noise (null vs undefined vs "")
          if (!areValuesEqual(newVal, oldVal)) {
            // Skip untracked or noisy fields if necessary
            if (key === 'updatedAt') continue;
            changes.push({ field: key, old: normalizeForDiff(oldVal), new: normalizeForDiff(newVal) });
          }
        }
      }

      if (changes.length > 0) {
        changedFields = changes.map((change) => change.field);
        // Resolve IDs to human readable values (Properties, Users)
        await enrichChangesWithReadableValues(changes);
        mark('7_txEnrichChanges');

        const stageChangeIndex = changes.findIndex(c => c.field === 'leadStage');
        if (stageChangeIndex !== -1) {
          const stageChange = changes.splice(stageChangeIndex, 1)[0];
          await logContactHistory(tx, data.contactId, internalUserId, 'STAGE_CHANGED', [stageChange]);
        }

        if (changes.length > 0) {
          await logContactHistory(tx, data.contactId, internalUserId, 'UPDATED', changes);
        }
        mark('8_txLogHistory');
      }

      await handleContactRoles(tx, data.contactId, data);
      mark('9_txHandleRoles');

      await enqueueContactSync(tx as Prisma.TransactionClient, {
        contactId: data.contactId,
        locationId: data.locationId,
        operation: 'update',
        payload: { preferredUserId: internalUserId }
      });
    });
    if (data.leadFollowUpDate && changedFields.includes("leadFollowUpDate")) await import("@/lib/access/visit")
      .then(({ savedResult }) => savedResult(data.locationId))
      .catch(() => console.warn("[Access] Could not record first result"));
    mark('10_txComplete');

    mark('11_returning');
    emitPerf('success');
    return { success: true, message: 'Contact updated successfully.', contact: savedContactSummary };

  } catch (error: any) {
    if (String(error?.code) === 'P2002') {
      const targets = Array.isArray(error?.meta?.target) ? error.meta.target.map(String) : [];

      if (targets.includes('phone') && data.phone) {
        const phoneDuplicate = await checkPhoneDuplicate(data.locationId, data.phone, data.contactId);
        if (phoneDuplicate?.type === 'Exact') {
          const allowed = await db.contact.findFirst({
            where: { id: phoneDuplicate.contact.id, ...buildContactManageWhere(access) }, select: { id: true },
          });
          if (!allowed) return { message: 'A contact with this phone already exists in this location.', success: false };
          return buildDuplicatePhoneState(phoneDuplicate.contact);
        }
      }
    }

    console.error('[updateContact] Database Error:', error);
    emitPerf('error');
    return {
      message: error.message || 'Database Error: Failed to Update Contact.',
      success: false,
    };
  }
}

export async function updateContactAction(contactId: string, data: Partial<ValidatedContactData>) {
    await assertCrmActionAllowed("contacts/actions.ts", "updateContactAction");
    await assertGenericContactInput(data as Record<string, unknown>);
  const access = await getActiveContactsAccess();
  if (!access) return { success: false, error: "Unauthorized" };
  const { userId, locationId } = access;

  // We already have clean data from the UI (mostly), but we need to ensure it fits ValidatedContactData
  // We can fetch the existing contact to fill in missing required fields if needed, 
  // but for partial updates, we might want a partial schema.
  // However, updateContactCore requires ValidatedContactData.

  // Fetch existing validation requirements (locationId is required for core logic)
  const existing = await db.contact.findFirst({
    where: { id: contactId, ...buildContactManageWhere(access) },
    select: { locationId: true, name: true, contactType: true }
  });

  if (!existing) return { success: false, error: "Contact not found" };

  const { contactType: _ignoredContactType, ...safeData } = data;

  // Construct full data object
  const fullData: any = {
    contactId,
    locationId: existing.locationId,
    name: existing.name, // Fallback
    contactType: existing.contactType || 'Lead',
    ...safeData
  };

  const res = await updateContactCore(fullData, userId);
  revalidatePath('/admin/contacts');
  return res.success ? { success: true } : { success: false, error: res.message };
}

export async function updateContactIdentityAction(contactId: string, data: ContactIdentityUpdateData) {
    await assertCrmActionAllowed("contacts/actions.ts", "updateContactIdentityAction");
  const t0 = performance.now();
  const normalizedContactId = String(contactId || '').trim();
  if (!normalizedContactId) return { success: false as const, error: 'Missing contact ID' };

  const validatedFields = contactIdentityUpdateSchema.safeParse(data);
  if (!validatedFields.success) {
    const errors = validatedFields.error.flatten().fieldErrors;
    const firstError = Object.values(errors).flat().find(Boolean);
    return {
      success: false as const,
      error: firstError || 'Invalid contact details.',
      errors,
    };
  }

  const patch = validatedFields.data;
  const requestedKeys = Object.keys(patch).filter((key) => patch[key as keyof typeof patch] !== undefined);
  if (requestedKeys.length === 0) return { success: false as const, error: 'No contact details changed.' };

  const access = await getActiveContactsAccess();
  if (!access) return { success: false as const, error: 'Unauthorized' };
  const { userId, locationId } = access;

  const existing = await db.contact.findFirst({
    where: { id: normalizedContactId, ...buildContactManageWhere(access) },
    select: {
      id: true,
      locationId: true,
      name: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      preferredLang: true,
      contactType: true,
      leadGoal: true,
    },
  });

  if (!existing) return { success: false as const, error: 'Contact not found' };

  if (patch.contactType && shouldPreserveLeadTypeAgainstGenericContactDowngrade(existing, { contactType: patch.contactType })) {
    return {
      success: false as const,
      error: 'This contact has an active lead goal. Clear the lead goal before changing it from Lead to Contact.',
    };
  }

  if (patch.email && !areValuesEqual(patch.email, existing.email)) {
    const duplicate = await db.contact.findFirst({
      where: {
        locationId: existing.locationId,
        email: patch.email,
        NOT: { id: existing.id },
      },
      select: { id: true },
    });
    if (duplicate) return { success: false as const, error: 'Contact with this email already exists.' };
  }

  if (patch.phone && !areValuesEqual(patch.phone, existing.phone)) {
    const phoneDuplicate = await checkPhoneDuplicate(existing.locationId, patch.phone, existing.id);
    if (phoneDuplicate?.type === 'Exact') {
      return {
        success: false as const,
        error: 'Phone already exists. Open the existing contact instead.',
        duplicateContact: phoneDuplicate.contact,
      };
    }
  }

  const dbUser = await db.user.findUnique({ where: { clerkId: userId }, select: { id: true } });
  const internalUserId = dbUser?.id || null;

  const updateData: Prisma.ContactUpdateInput = {};
  for (const key of requestedKeys) {
    const typedKey = key as keyof ContactIdentityUpdateData;
    const value = patch[typedKey];
    if (value === undefined) continue;
    (updateData as any)[typedKey] = value;
  }

  const changes = requestedKeys
    .map((key) => {
      const typedKey = key as keyof ContactIdentityUpdateData;
      const oldValue = existing[typedKey as keyof typeof existing];
      const newValue = patch[typedKey];
      if (areValuesEqual(oldValue, newValue)) return null;
      return { field: key, old: normalizeForDiff(oldValue), new: normalizeForDiff(newValue) };
    })
    .filter((change): change is { field: string; old: any; new: any } => !!change);

  if (changes.length === 0) {
    return {
      success: true as const,
      contact: buildContactIdentityPatch(existing),
      unchanged: true as const,
    };
  }

  const updatedContact = await db.$transaction(async (tx) => {
    const updated = await tx.contact.update({
      where: { id: existing.id },
      data: withChangedProfileVerificationInvalidation(updateData, existing),
      select: {
        id: true,
        name: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        preferredLang: true,
        contactType: true,
      },
    });

    await upsertManualContactLanguage(tx, updated.id, existing.locationId, updated.preferredLang);
    await logContactHistory(tx, updated.id, internalUserId, 'UPDATED', changes);
    await enqueueContactSync(tx as Prisma.TransactionClient, {
      contactId: updated.id,
      locationId: existing.locationId,
      operation: 'update',
      payload: { preferredUserId: internalUserId, fields: changes.map((change) => change.field) },
    });

    return updated;
  });

  console.log('[updateContactIdentityAction:perf]', JSON.stringify({
    total_ms: Math.round(performance.now() - t0),
    contactId: existing.id,
    locationId: existing.locationId,
    changedFields: changes.map((change) => change.field),
  }));

  revalidateTag('conversations:list');
  revalidateTag('conversations:workspace');
  revalidateTag('conversations:workspace:core');
  revalidateTag('conversations:workspace:sidebar');

  return {
    success: true as const,
    contact: buildContactIdentityPatch(updatedContact),
  };
}

export async function updateContactTypeAction(contactId: string, contactType: ContactType) {
    await assertCrmActionAllowed("contacts/actions.ts", "updateContactTypeAction");
  const normalizedContactId = String(contactId || '').trim();
  if (!normalizedContactId) return { success: false as const, error: 'Missing contact ID' };
  if (!CONTACT_TYPES.includes(contactType)) return { success: false as const, error: 'Invalid contact type' };

  const access = await getActiveContactsAccess();
  if (!access) return { success: false as const, error: 'Unauthorized' };
  const { userId, locationId } = access;

  const dbUser = await db.user.findUnique({
    where: { clerkId: userId },
    select: { id: true },
  });
  const internalUserId = dbUser?.id || null;

  const existing = await db.contact.findFirst({
    where: { id: normalizedContactId, ...buildContactManageWhere(access) },
    select: {
      id: true,
      locationId: true,
      contactType: true,
      name: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      preferredLang: true,
      message: true,
      leadGoal: true,
    },
  });

  if (!existing) return { success: false as const, error: 'Contact not found' };

  if (shouldPreserveLeadTypeAgainstGenericContactDowngrade(existing, { contactType })) {
    return {
      success: false as const,
      error: 'This contact has an active lead goal. Clear the lead goal before changing it from Lead to Contact.',
    };
  }

  if (existing.contactType === contactType) {
    return {
      success: true as const,
      contact: {
        id: existing.id,
        name: existing.name || '',
        firstName: existing.firstName || null,
        lastName: existing.lastName || null,
        email: existing.email || null,
        phone: existing.phone || null,
        preferredLang: existing.preferredLang || null,
        message: existing.message || null,
        contactType: existing.contactType || null,
      },
    };
  }

  const updatedContact = await db.$transaction(async (tx) => {
    const updated = await tx.contact.update({
      where: { id: existing.id },
      data: withProfileVerificationInvalidation({ contactType }),
      select: {
        id: true,
        name: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        preferredLang: true,
        message: true,
        contactType: true,
      },
    });

    await logContactHistory(tx, existing.id, internalUserId, 'UPDATED', [{
      field: 'contactType',
      old: normalizeForDiff(existing.contactType),
      new: normalizeForDiff(contactType),
    }]);

    await enqueueContactSync(tx as Prisma.TransactionClient, {
      contactId: existing.id,
      locationId: existing.locationId,
      operation: 'update',
      payload: { preferredUserId: internalUserId, fields: ['contactType'] },
    });

    return updated;
  });

  revalidatePath('/admin/contacts');

  return {
    success: true as const,
    contact: {
      id: updatedContact.id,
      name: updatedContact.name || '',
      firstName: updatedContact.firstName || null,
      lastName: updatedContact.lastName || null,
      email: updatedContact.email || null,
      phone: updatedContact.phone || null,
      preferredLang: updatedContact.preferredLang || null,
      message: updatedContact.message || null,
      contactType: updatedContact.contactType || null,
    },
  };
}

export async function updateContact(
  prevState: CreateContactState,
  formData: FormData
): Promise<CreateContactState> {
    await assertCrmActionAllowed("contacts/actions.ts", "updateContact");
    await assertGenericContactInput(Object.fromEntries(formData.entries()));
  const t0 = performance.now();
  const timings: Record<string, number> = {};
  const mark = (label: string) => {
    timings[label] = Math.round(performance.now() - t0);
  };

  const validatedFields = updateContactSchema.safeParse({
    contactId: formData.get('contactId'),
    name: formData.get('name') || undefined,
    firstName: formData.get('firstName') || undefined,
    lastName: formData.get('lastName') || undefined,
    email: formData.get('email') || '',
    phone: formData.get('phone') || undefined,
    message: formData.get('message') || undefined,
    preferredLang: formData.get('preferredLang') || undefined,
    locationId: formData.get('locationId') || undefined,
    contactType: formData.get('contactType') || undefined,
    roleType: formData.get('roleType') || undefined,
    entityId: formData.get('entityId') || undefined,
    entityIds: formData.get('entityIds') || undefined,
    roleName: formData.get('roleName') || undefined,

    dateOfBirth: formData.get('dateOfBirth') || undefined,
    tags: formData.get('tags') || undefined,
    address1: formData.get('address1') || undefined,
    city: formData.get('city') || undefined,
    state: formData.get('state') || undefined,
    postalCode: formData.get('postalCode') || undefined,
    country: formData.get('country') || undefined,

    leadGoal: formData.get('leadGoal') || undefined,
    leadPriority: formData.get('leadPriority') || undefined,
    leadStage: formData.get('leadStage') || undefined,
    leadSource: formData.get('leadSource') || undefined,
    leadNextAction: formData.get('leadNextAction') || undefined,
    leadFollowUpDate: formData.get('leadFollowUpDate') || undefined,
    leadAssignedToAgent: formData.get('leadAssignedToAgent') || undefined,
    leadOtherDetails: formData.get('leadOtherDetails') as string || undefined,

    requirementStatus: formData.get('requirementStatus') || undefined,
    requirementDistrict: formData.get('requirementDistrict') || undefined,
    requirementBedrooms: formData.get('requirementBedrooms') || undefined,
    requirementMinPrice: formData.get('requirementMinPrice') || undefined,
    requirementMaxPrice: formData.get('requirementMaxPrice') || undefined,
    requirementCondition: formData.get('requirementCondition') || undefined,
    requirementPropertyTypes: formData.get('requirementPropertyTypes') || undefined,
    requirementPropertyLocations: formData.get('requirementPropertyLocations') || undefined,
    requirementOtherDetails: formData.get('requirementOtherDetails') || undefined,

    matchingPropertiesToMatch: formData.get('matchingPropertiesToMatch') || undefined,
    matchingEmailMatchedProperties: formData.get('matchingEmailMatchedProperties') || undefined,
    matchingNotificationFrequency: formData.get('matchingNotificationFrequency') || undefined,
    matchingLastMatchDate: formData.get('matchingLastMatchDate') || undefined,

    propertiesInterested: formData.get('propertiesInterested') || undefined,
    propertiesInspected: formData.get('propertiesInspected') || undefined,
    propertiesEmailed: formData.get('propertiesEmailed') || undefined,
    propertiesMatched: formData.get('propertiesMatched') || undefined,

    propertyWonValue: formData.get('propertyWonValue') || undefined,
    wonCommission: formData.get('wonCommission') || undefined,
    propertyWonReference: formData.get('propertyWonReference') || undefined,
    propertyWonDate: formData.get('propertyWonDate') || undefined,
  });
  mark('validation');

  if (!validatedFields.success) {
    console.log('[updateContact] Validation failed', validatedFields.error.flatten().fieldErrors);
    return {
      errors: validatedFields.error.flatten().fieldErrors,
      message: 'Missing Fields. Failed to Update Contact.',
      success: false,
    };
  }

  const data = validatedFields.data;
  const { userId } = await auth();
  if (!userId) {
    return { success: false, message: 'Unauthorized' };
  }

  const result = await updateContactCore(data, userId);
  mark('auth');
  mark('core_complete');
  console.log('[updateContact:outer:perf]', JSON.stringify({
    success: !!result.success,
    total_ms: Math.round(performance.now() - t0),
    contactId: data.contactId,
    locationId: data.locationId,
    timings,
  }));

  return {
    message: result.message || (result.success ? 'Contact updated successfully.' : 'Update failed'),
    success: result.success,
    errors: result.errors,
    duplicateContact: result.duplicateContact,
    contact: {
      id: data.contactId,
      name: data.name,
      firstName: data.firstName ?? null,
      lastName: data.lastName ?? null,
      email: data.email || null,
      phone: data.phone || null,
      preferredLang: data.preferredLang || null,
      message: data.message || null,
      contactType: data.contactType || null,
    }
  };
}


export async function deleteContactRole(roleId: string, type: 'property' | 'company') {
    await assertCrmActionAllowed("contacts/actions.ts", "deleteContactRole");
    await assertGenericContactInput({ roleType: type });
  const access = await getActiveContactsAccess();
  if (!access) return { success: false, message: 'Unauthorized' };
  const { locationId } = access;

  try {
    let contactId: string | undefined;

    if (type === 'property') {
      const role = await db.contactPropertyRole.findUnique({
        where: { id: roleId },
        select: { contactId: true }
      });
      contactId = role?.contactId;
    } else {
      const role = await db.contactCompanyRole.findUnique({
        where: { id: roleId },
        select: { contactId: true }
      });
      contactId = role?.contactId;
    }

    if (!contactId) return { success: false, message: 'Role not found.' };

    const contact = await db.contact.findFirst({
      where: { id: contactId, ...buildContactManageWhere(access) },
      select: { locationId: true }
    });

    if (!contact) return { success: false, message: 'Contact not found.' };

    if (type === 'property') {
      await db.contactPropertyRole.delete({ where: { id: roleId } });
    } else {
      await db.contactCompanyRole.delete({ where: { id: roleId } });
    }
    revalidatePath('/admin/contacts');
    return { success: true, message: 'Role deleted successfully.' };
  } catch (error) {
    console.error('Failed to delete role:', error);
    return { success: false, message: 'Failed to delete role.' };
  }
}

const createCompanySchema = z.object({
  name: z.string().min(1, 'Name is required'),
  email: z.string().email('Invalid email address').optional().or(z.literal('')),
  phone: z.string().optional(),
  website: z.string().optional(),
  locationId: z.string().min(1, 'Location ID is required'),
  type: z.string().optional(),
});

// --- Conflict Resolution Actions ---



export async function getGoogleContactAction(resourceName: string) {
    await assertCrmActionAllowed("contacts/actions.ts", "getGoogleContactAction");
  const { userId } = await auth();
  if (!userId) return { success: false, message: 'Unauthorized' };

  try {
    // Check current user's Google connection
    const user = await db.user.findUnique({
      where: { clerkId: userId },
      select: { id: true, googleSyncEnabled: true }
    });

    if (!user?.googleSyncEnabled || !(await hasGoogleTokens(user.id, { requireRefreshToken: true }))) {
      return { success: false, message: 'GOOGLE_NOT_CONNECTED' };
    }

    const { getGoogleContact } = await import('@/lib/google/people');
    const result = await getGoogleContact(user.id, resourceName);

    if (!result) return { success: false, message: 'Contact not found in Google' };
    return { success: true, data: result };
  } catch (error: any) {
    if (error.message === 'GOOGLE_AUTH_EXPIRED') {
      return { success: false, message: 'GOOGLE_AUTH_EXPIRED' };
    }
    console.error('[getGoogleContactAction] Error:', error);
    return { success: false, message: 'Failed to fetch contact' };
  }
}

export async function warmupGoogleContactsSearchAction() {
    await assertCrmActionAllowed("contacts/actions.ts", "warmupGoogleContactsSearchAction");
  const { userId } = await auth();
  if (!userId) return { success: false, message: 'Unauthorized' };

  try {
    const user = await db.user.findUnique({
      where: { clerkId: userId },
      select: { id: true, googleSyncEnabled: true }
    });

    if (!user?.googleSyncEnabled || !(await hasGoogleTokens(user.id, { requireRefreshToken: true }))) {
      return { success: false, message: 'GOOGLE_NOT_CONNECTED' };
    }

    const { warmupGoogleContactsSearch } = await import('@/lib/google/people');
    const result = await warmupGoogleContactsSearch(user.id);
    return { success: true, refreshed: result.refreshed };
  } catch (error: any) {
    if (error.message === 'GOOGLE_AUTH_EXPIRED') {
      return { success: false, message: 'GOOGLE_AUTH_EXPIRED' };
    }
    console.error('[warmupGoogleContactsSearchAction] Error:', error);
    return { success: false, message: 'Failed to warm up Google contacts search' };
  }
}

export async function searchGoogleContactsAction(
  query: string,
  options?: { phoneFallback?: boolean; includeMetadata?: boolean; pageSize?: number }
) {
    await assertCrmActionAllowed("contacts/actions.ts", "searchGoogleContactsAction");
  const { userId } = await auth();
  if (!userId) return { success: false, message: 'Unauthorized' };

  try {
    // Check current user's Google connection
    const user = await db.user.findUnique({
      where: { clerkId: userId },
      select: { id: true, googleSyncEnabled: true }
    });

    if (!user?.googleSyncEnabled || !(await hasGoogleTokens(user.id, { requireRefreshToken: true }))) {
      return { success: false, message: 'GOOGLE_NOT_CONNECTED' };
    }

    const { searchGoogleContacts } = await import('@/lib/google/people');
    const results = await searchGoogleContacts(user.id, query, options);
    return { success: true, data: results };
  } catch (error: any) {
    if (error.message === 'GOOGLE_AUTH_EXPIRED') {
      return { success: false, message: 'GOOGLE_AUTH_EXPIRED' };
    }
    console.error('[searchGoogleContactsAction] Error:', error);
    return { success: false, message: 'Failed to search contacts' };
  }
}

export async function importNewGoogleContactAction(resourceName: string, expectedLocationId: string) {
    await assertCrmActionAllowed("contacts/actions.ts", "importNewGoogleContactAction");
  const access = await getActiveContactsAccess(expectedLocationId);
  if (!access) return { success: false, message: 'Unauthorized: Invalid active location.' };
  const { userId, locationId } = access;

  try {
    // Check current user's Google connection
    const user = await db.user.findUnique({
      where: { clerkId: userId },
      select: { id: true, googleSyncEnabled: true }
    });

    if (!user?.googleSyncEnabled || !(await hasGoogleTokens(user.id, { requireRefreshToken: true }))) {
      return { success: false, message: 'GOOGLE_NOT_CONNECTED' };
    }

    const { getGoogleContact } = await import('@/lib/google/people');
    const googleData = await getGoogleContact(user.id, resourceName);

    if (!googleData) return { success: false, message: 'Contact not found in Google' };

    // Must have at least a name or some contact info
    if (!googleData.name && !googleData.email && !googleData.phone) {
      return { success: false, message: 'Google contact must have at least a name, email, or phone number.' };
    }

    const dbUser = await db.user.findUnique({ where: { clerkId: userId }, select: { id: true } });
    const internalUserId = dbUser?.id || null;

    const existingContact = await findExistingContactForGoogleImport(locationId, googleData, resourceName);
    if (existingContact) {
      const allowedExisting = await db.contact.findFirst({
        where: { id: existingContact.id, ...buildContactManageWhere(access) },
        select: { id: true },
      });
      if (!allowedExisting) {
        return { success: false, message: 'A matching contact exists but is assigned to another member.' };
      }
      if (!existingContact.googleContactId) {
        const updates: any = {
          googleContactId: resourceName,
          googleContactUpdatedAt: googleData.updateTime,
          lastGoogleSync: new Date(),
        };
        if (!existingContact.name && googleData.name) updates.name = googleData.name;
        if (!existingContact.email && googleData.email) updates.email = googleData.email;
        if (!existingContact.phone && googleData.phone) updates.phone = googleData.phone;
        const updatedIdentityFields = ['name', 'email', 'phone'].some((field) => field in updates);

        await db.$transaction(async (tx) => {
          await tx.contact.update({
            where: { id: existingContact.id },
            data: updates,
          });
          await logContactHistory(tx, existingContact.id, internalUserId, 'LINKED_TO_GOOGLE', {
            googleContactId: resourceName,
            matchedBy: existingContact.email && googleData.email ? 'email' : 'phone',
          });
        });

        revalidatePath('/admin/contacts');
        return {
          success: true,
          message: updatedIdentityFields
            ? 'Existing contact updated and linked to Google.'
            : 'Existing contact linked to Google.',
          contactId: existingContact.id,
          existing: true,
          linked: true,
          importOutcome: updatedIdentityFields ? 'updated' : 'linked',
        };
      }

      return {
        success: true,
        message: existingContact.googleContactId === resourceName
          ? 'Google contact is already linked. Opening existing contact.'
          : 'Existing local contact found. Google link left unchanged.',
        contactId: existingContact.id,
        existing: true,
        linked: existingContact.googleContactId === resourceName,
        importOutcome: 'existing',
      };
    }

    // Transaction to create contact cleanly
    const contact = await db.$transaction(async (tx) => {
      // Split name blindly (this isn't perfect for all names but matches standard logic)
      let firstName = '';
      let lastName = '';
      if (googleData.name) {
        const parts = googleData.name.split(' ');
        firstName = parts[0];
        lastName = parts.slice(1).join(' ');
      }

      const createdContact = await tx.contact.create({
        data: {
          locationId,
          name: googleData.name || 'Google Contact',
          firstName: firstName || undefined,
          lastName: lastName || undefined,
          email: googleData.email || undefined,
          phone: googleData.phone || undefined,
          status: 'new',
          contactType: 'Lead',
          assignedUserId: access.internalUserId,
          leadAssignedToAgent: access.internalUserId,
          // Set as linked to Google immediately
          googleContactId: resourceName,
          googleContactUpdatedAt: googleData.updateTime,
          lastGoogleSync: new Date()
        }
      });

      await logContactHistory(tx, createdContact.id, internalUserId, 'CREATED_FROM_GOOGLE');

      await enqueueContactSync(tx as Prisma.TransactionClient, {
        contactId: createdContact.id,
        locationId,
        operation: 'create',
        payload: { preferredUserId: internalUserId },
        providers: ['ghl']
      });

      return createdContact;
    });

    revalidatePath('/admin/contacts');
    return { success: true, message: 'Contact imported successfully.', contactId: contact.id, importOutcome: 'imported' };

  } catch (error: any) {
    if (error.message === 'GOOGLE_AUTH_EXPIRED') {
      return { success: false, message: 'GOOGLE_AUTH_EXPIRED' };
    }
    console.error('[importNewGoogleContactAction] Error:', error);
    return { success: false, message: 'Failed to import Google contact' };
  }
}

export async function resolveSyncConflict(
  contactId: string,
  resolution: 'use_google' | 'use_local' | 'link_only',
  googleData?: {
    resourceName: string,
    name?: string | null,
    email?: string | null,
    phone?: string | null,
    etag?: string,
    updateTime?: Date
  },
  options?: {
    skipRevalidate?: boolean;
  }
) {
    await assertCrmActionAllowed("contacts/actions.ts", "resolveSyncConflict");
  const access = await getActiveContactsAccess();
  if (!access) return { success: false, message: 'Unauthorized' };
  const { userId, locationId } = access;

  try {
    const getContactPatch = async () => db.contact.findFirst({
      where: { id: contactId, ...buildContactManageWhere(access) },
      select: {
        name: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        dateOfBirth: true,
        address1: true,
        city: true,
        state: true,
        postalCode: true,
        country: true,
        googleContactId: true,
        lastGoogleSync: true,
        googleContactUpdatedAt: true,
        error: true,
      }
    });

    // Get internal user ID and check Google connection
    const user = await db.user.findUnique({
      where: { clerkId: userId },
      select: { id: true, googleSyncEnabled: true }
    });
    if (!user) return { success: false, message: 'User not found' };

    if (!user.googleSyncEnabled || !(await hasGoogleTokens(user.id, { requireRefreshToken: true }))) {
      return { success: false, message: 'GOOGLE_NOT_CONNECTED' };
    }

    const contact = await db.contact.findFirst({ where: { id: contactId, ...buildContactManageWhere(access) } });
    if (!contact) return { success: false, message: 'Contact not found' };

    // 1. USE GOOGLE (Overwrite Local)
    if (resolution === 'use_google' && googleData?.resourceName) {
      console.log(`[Resolve Conflict] Overwriting Local Contact ${contactId} with Google Data`);

      await db.contact.update({
        where: { id: contactId },
        data: withProfileVerificationInvalidation({
          name: googleData.name || contact.name,
          email: googleData.email || contact.email,
          phone: googleData.phone || contact.phone,
          googleContactId: googleData.resourceName,
          googleContactUpdatedAt: googleData.updateTime,
          lastGoogleSync: new Date(),
          error: null // Clear Error
        })
      });

      if (!options?.skipRevalidate) revalidatePath('/admin/contacts');
      const syncState = await db.contact.findUnique({
        where: { id: contactId },
        select: { googleContactId: true, lastGoogleSync: true, googleContactUpdatedAt: true, error: true }
      });
      const contactPatch = await getContactPatch();
      return { success: true, message: 'Resolved: Updated local contact from Google.', syncState, contactPatch };
    }

    // 3. LINK ONLY
    if (resolution === 'link_only' && googleData?.resourceName) {
      console.log(`[Resolve Conflict] Linking Local ${contactId} to Google ${googleData.resourceName}`);

      await db.contact.update({
        where: { id: contactId },
        data: {
          googleContactId: googleData.resourceName,
          googleContactUpdatedAt: googleData.updateTime || new Date(),
          lastGoogleSync: new Date(),
          error: null
        }
      });

      if (!options?.skipRevalidate) revalidatePath('/admin/contacts');
      const syncState = await db.contact.findUnique({
        where: { id: contactId },
        select: { googleContactId: true, lastGoogleSync: true, googleContactUpdatedAt: true, error: true }
      });
      const contactPatch = await getContactPatch();
      return { success: true, message: 'Linked successfully.', syncState, contactPatch };
    }

    // 2. USE LOCAL (Overwrite Google - Force Push)
    if (resolution === 'use_local') {
      console.log(`[Resolve Conflict] Overwriting Google Contact with Local Data`);

      // If we have a target Google ID (e.g. selected from search), link it first
      if (googleData?.resourceName) {
        await db.contact.update({
          where: { id: contactId },
          data: { googleContactId: googleData.resourceName, error: null }
        });
      }

      // Push to Google using current user
      const { syncContactToGoogle } = await import('@/lib/google/people');
      await syncContactToGoogle(user.id, contactId);

      if (!options?.skipRevalidate) revalidatePath('/admin/contacts');
      const syncState = await db.contact.findUnique({
        where: { id: contactId },
        select: { googleContactId: true, lastGoogleSync: true, googleContactUpdatedAt: true, error: true }
      });
      const contactPatch = await getContactPatch();
      return { success: true, message: 'Pushed local data to Google.', syncState, contactPatch };
    }

    return { success: false, message: 'Invalid Resolution Action' };

  } catch (error: any) {
    if (error.message === 'GOOGLE_AUTH_EXPIRED') {
      return { success: false, message: 'GOOGLE_AUTH_EXPIRED' };
    }
    console.error('[resolveSyncConflict] Error:', error);
    return { success: false, message: 'Conflict Resolution Failed' };
  }
}

export type CreateCompanyState = {
  errors?: Record<string, string[] | undefined>;
  message?: string;
  success?: boolean;
  company?: { id: string; name: string };
};

export async function createCompany(
  prevState: CreateCompanyState,
  formData: FormData
): Promise<CreateCompanyState> {
    await assertCrmActionAllowed("contacts/actions.ts", "createCompany");
  const validatedFields = createCompanySchema.safeParse({
    name: formData.get('name'),
    email: formData.get('email'),
    phone: formData.get('phone'),
    website: formData.get('website'),
    locationId: formData.get('locationId'),
    type: formData.get('type'),
  });

  if (!validatedFields.success) {
    return {
      errors: validatedFields.error.flatten().fieldErrors,
      message: 'Missing Fields. Failed to Create Company.',
      success: false,
    };
  }

  const { name, email, phone, website, locationId, type } = validatedFields.data;

  const { userId } = await auth();
  if (!userId) return { success: false, message: 'Unauthorized' };

  const hasAccess = await verifyUserHasAccessToLocation(userId, locationId);
  if (!hasAccess) return { success: false, message: 'Unauthorized: You do not have access to this location.' };

  try {
    const company = await db.company.create({
      data: {
        name,
        email: email || null,
        phone: phone || null,
        website: website || null,
        locationId,
        type: type || null,
      },
    });

    revalidatePath('/admin/contacts');
    return {
      message: 'Company created successfully.',
      success: true,
      company: { id: company.id, name: company.name },
    };
  } catch (error) {
    console.error('[createCompany] Database Error:', error);
    return {
      message: 'Database Error: Failed to Create Company.',
      success: false,
    };
  }
}

// Viewings

const viewingStatusSchema = z.enum(['scheduled', 'confirmed', 'lead_confirmed', 'completed', 'cancelled', 'no_show']);

const viewingSchema = z.object({
  locationId: z.string().min(1, 'Location ID is required'),
  contactId: z.string().optional().nullable(),
  propertyId: z.string().optional().nullable(),
  userId: z.string().min(1, 'Agent/User ID is required'),
  status: viewingStatusSchema.default('scheduled'),
  date: z.string().optional(),
  scheduledAtIso: z.string().optional(),
  scheduledLocal: z.string().optional(),
  scheduledTimeZone: z.string().optional(),
  notes: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  location: z.string().optional(),
  duration: z.coerce.number().int().min(15).max(480).multipleOf(15).default(30),
});

type ResolvedViewingAgentTimeZone =
  | { ok: true; timeZone: string; source: 'user' | 'location' }
  | { ok: false; message: string };

async function resolveViewingAgentTimeZone(params: {
  agentUserId: string;
  locationId: string;
}): Promise<ResolvedViewingAgentTimeZone> {
  const [agent, location] = await Promise.all([
    db.user.findUnique({
      where: { id: params.agentUserId },
      select: { id: true, timeZone: true },
    }),
    db.location.findUnique({
      where: { id: params.locationId },
      select: { timeZone: true },
    }),
  ]);

  if (!agent?.id) {
    return { ok: false, message: 'Assigned agent not found.' };
  }

  if (agent.timeZone) {
    try {
      return { ok: true, timeZone: normalizeIanaTimeZoneOrThrow(agent.timeZone), source: 'user' };
    } catch {
      return {
        ok: false,
        message: `Assigned agent timezone is invalid (${agent.timeZone}). Update the agent profile timezone.`,
      };
    }
  }

  if (location?.timeZone) {
    try {
      return { ok: true, timeZone: normalizeIanaTimeZoneOrThrow(location.timeZone), source: 'location' };
    } catch {
      return {
        ok: false,
        message: `Location timezone is invalid (${location.timeZone}). Update the location timezone.`,
      };
    }
  }

  return {
    ok: false,
    message: 'Missing timezone for viewing scheduling. Set agent timezone first, or set the location timezone as fallback.',
  };
}

function getViewingDateTimeTelemetryBucket(error: unknown): string {
  if (!(error instanceof ViewingDateTimeValidationError)) return 'unknown';

  if (error.code === 'MISSING_TIMEZONE' || error.code === 'INVALID_TIMEZONE') return 'missing_timezone';
  if (error.code === 'DST_AMBIGUOUS_LOCAL_TIME') return 'dst_ambiguous_local_time';
  if (error.code === 'DST_INVALID_LOCAL_TIME') return 'invalid_local_time_dst_gap';
  if (error.code === 'INVALID_LOCAL_DATETIME') return 'invalid_local_time';
  if (error.code === 'INVALID_ABSOLUTE_DATETIME') return 'invalid_absolute_time';
  return 'unknown';
}

function toViewingDateTimeErrorMessage(error: unknown): string {
  if (!(error instanceof ViewingDateTimeValidationError)) {
    return 'Failed to parse viewing datetime.';
  }

  if (error.code === 'MISSING_TIMEZONE' || error.code === 'INVALID_TIMEZONE') {
    return 'Missing or invalid timezone for viewing scheduling. Set agent timezone first, or location timezone as fallback.';
  }
  if (error.code === 'DST_AMBIGUOUS_LOCAL_TIME') {
    return 'Selected local time is ambiguous due to DST change. Please choose a different time.';
  }
  if (error.code === 'DST_INVALID_LOCAL_TIME') {
    return 'Selected local time does not exist due to DST change. Please choose a different time.';
  }
  if (error.code === 'INVALID_LOCAL_DATETIME' || error.code === 'INVALID_ABSOLUTE_DATETIME') {
    return 'Invalid viewing date/time format.';
  }
  return error.message || 'Failed to parse viewing datetime.';
}

const ACTIVE_VIEWING_SCHEDULE_STATUSES = ['scheduled', 'confirmed', 'lead_confirmed'];
const VIEWING_CONFLICT_LOOKAROUND_MS = 12 * 60 * 60 * 1000;
const VIEWING_DUPLICATE_WINDOW_MS = 15 * 60 * 1000;

function getViewingEndAt(row: { date: Date; endAt?: Date | null; duration?: number | null }) {
  if (row.endAt) return row.endAt;
  const duration = Number.isFinite(Number(row.duration)) ? Number(row.duration) : 30;
  return new Date(row.date.getTime() + duration * 60 * 1000);
}

function viewingRangesOverlap(leftStart: Date, leftEnd: Date, rightStart: Date, rightEnd: Date) {
  return leftStart < rightEnd && leftEnd > rightStart;
}

function formatViewingConflictTime(row: { date: Date; scheduledLocal?: string | null; scheduledTimeZone?: string | null }) {
  if (row.scheduledLocal) {
    return row.scheduledTimeZone ? `${row.scheduledLocal} (${row.scheduledTimeZone})` : row.scheduledLocal;
  }
  return row.date.toISOString();
}

function formatViewingConflictSubject(row: any) {
  const property = row.property?.reference || row.property?.title || null;
  const contact = row.contact?.name || null;
  if (property && contact) return `${property} with ${contact}`;
  return property || contact || row.title || 'another viewing';
}

async function validateViewingScheduleAvailability(params: {
  viewingId?: string | null;
  userId: string;
  contactId?: string | null;
  propertyId?: string | null;
  status: z.infer<typeof viewingStatusSchema>;
  startAt: Date;
  endAt: Date;
}) {
  if (!ACTIVE_VIEWING_SCHEDULE_STATUSES.includes(params.status)) {
    return { ok: true as const };
  }

  const viewingIdFilter = params.viewingId ? { id: { not: params.viewingId } } : {};
  const windowStart = new Date(params.startAt.getTime() - VIEWING_CONFLICT_LOOKAROUND_MS);
  const windowEnd = new Date(params.endAt.getTime() + VIEWING_CONFLICT_LOOKAROUND_MS);
  const duplicateStart = new Date(params.startAt.getTime() - VIEWING_DUPLICATE_WINDOW_MS);
  const duplicateEnd = new Date(params.startAt.getTime() + VIEWING_DUPLICATE_WINDOW_MS);

  const baseSelect = {
    id: true,
    title: true,
    date: true,
    endAt: true,
    duration: true,
    scheduledLocal: true,
    scheduledTimeZone: true,
    contact: { select: { name: true } },
    property: { select: { reference: true, title: true } },
  };

  const [agentCandidates, contactCandidates, duplicateCandidates] = await Promise.all([
    db.viewing.findMany({
      where: {
        ...viewingIdFilter,
        userId: params.userId,
        status: { in: ACTIVE_VIEWING_SCHEDULE_STATUSES },
        date: { gte: windowStart, lt: windowEnd },
      },
      select: baseSelect,
      orderBy: { date: 'asc' },
      take: 12,
    }),
    params.contactId
      ? db.viewing.findMany({
        where: {
          ...viewingIdFilter,
          contactId: params.contactId,
          status: { in: ACTIVE_VIEWING_SCHEDULE_STATUSES },
          date: { gte: windowStart, lt: windowEnd },
        },
        select: baseSelect,
        orderBy: { date: 'asc' },
        take: 12,
      })
      : Promise.resolve([]),
    params.contactId && params.propertyId
      ? db.viewing.findMany({
        where: {
          ...viewingIdFilter,
          contactId: params.contactId,
          propertyId: params.propertyId,
          status: { in: ACTIVE_VIEWING_SCHEDULE_STATUSES },
          date: { gte: duplicateStart, lte: duplicateEnd },
        },
        select: baseSelect,
        orderBy: { date: 'asc' },
        take: 4,
      })
      : Promise.resolve([]),
  ]);

  const agentConflict = agentCandidates.find((candidate) =>
    viewingRangesOverlap(params.startAt, params.endAt, candidate.date, getViewingEndAt(candidate))
  );
  if (agentConflict) {
    return {
      ok: false as const,
      message: `Assigned agent already has ${formatViewingConflictSubject(agentConflict)} at ${formatViewingConflictTime(agentConflict)}.`,
    };
  }

  const contactConflict = contactCandidates.find((candidate) =>
    viewingRangesOverlap(params.startAt, params.endAt, candidate.date, getViewingEndAt(candidate))
  );
  if (contactConflict) {
    return {
      ok: false as const,
      message: `This contact already has ${formatViewingConflictSubject(contactConflict)} at ${formatViewingConflictTime(contactConflict)}.`,
    };
  }

  const duplicateViewing = duplicateCandidates[0] || null;
  if (duplicateViewing) {
    return {
      ok: false as const,
      message: `A viewing for this contact and property is already scheduled around ${formatViewingConflictTime(duplicateViewing)}.`,
    };
  }

  return { ok: true as const };
}

async function syncContactInspectedPropertiesFromViewings(
  prismaClient: any,
  contactId: string
): Promise<string[]> {
  const viewingRows = await prismaClient.viewing.findMany({
    where: { contactId },
    orderBy: [{ date: 'desc' }, { updatedAt: 'desc' }, { id: 'desc' }],
    select: { propertyId: true }
  });

  const dedupedPropertyIds: string[] = Array.from(new Set<string>(
    viewingRows
      .map((row: any) => String(row?.propertyId || '').trim())
      .filter(Boolean)
  ));

  await prismaClient.contact.update({
    where: { id: contactId },
    data: { propertiesInspected: dedupedPropertyIds }
  });

  return dedupedPropertyIds;
}

export async function createViewing(
  prevState: any,
  formData: FormData
) {
    await assertCrmActionAllowed("contacts/actions.ts", "createViewing");
  const validatedFields = viewingSchema.safeParse({
    locationId: formData.get('locationId'),
    contactId: formData.get('contactId') || undefined,
    propertyId: formData.get('propertyId') || undefined,
    userId: formData.get('userId'),
    status: formData.get('status') || 'scheduled',
    date: formData.get('date') || undefined,
    scheduledAtIso: formData.get('scheduledAtIso') || undefined,
    scheduledLocal: formData.get('scheduledLocal') || undefined,
    scheduledTimeZone: formData.get('scheduledTimeZone') || undefined,
    notes: formData.get('notes') || undefined,
    title: formData.get('title') || undefined,
    description: formData.get('description') || undefined,
    location: formData.get('location') || undefined,
    duration: formData.get('duration') || 30,
  });

  if (!validatedFields.success) {
    return {
      errors: validatedFields.error.flatten().fieldErrors,
      message: 'Missing Fields. Failed to Create Viewing.',
      success: false,
    };
  }

  const data = validatedFields.data;
  if (!data.date && !data.scheduledAtIso && !data.scheduledLocal) {
    return {
      message: 'Date is required to schedule a viewing.',
      success: false,
    };
  }

  const { userId: currentUserId } = await auth();
  if (!currentUserId) return { success: false, message: 'Unauthorized' };

  // Resolve internal user ID for history logging
  const dbUser = await db.user.findUnique({ where: { clerkId: currentUserId }, select: { id: true } });
  const internalUserId = dbUser?.id || null;

  const resolvedAgentTimeZone = await resolveViewingAgentTimeZone({
    agentUserId: data.userId,
    locationId: data.locationId,
  });
  if (!resolvedAgentTimeZone.ok) {
    return { success: false, message: resolvedAgentTimeZone.message };
  }

  let parsedSchedule;
  try {
    if (data.scheduledTimeZone && data.scheduledTimeZone !== resolvedAgentTimeZone.timeZone) {
      console.warn('[viewing_datetime_timezone_mismatch]', {
        operation: 'create',
        contactId: data.contactId,
        propertyId: data.propertyId,
        agentUserId: data.userId,
        scheduledTimeZoneInput: data.scheduledTimeZone,
        resolvedAgentTimeZone: resolvedAgentTimeZone.timeZone,
      });
    }

    parsedSchedule = parseViewingDateTimeInput({
      scheduledLocal: data.scheduledLocal || null,
      scheduledAtIso: data.scheduledAtIso || data.date || null,
      scheduledTimeZone: resolvedAgentTimeZone.timeZone,
      agentTimeZone: resolvedAgentTimeZone.timeZone,
    });

    console.info('[viewing_datetime_parse]', {
      operation: 'create',
      contactId: data.contactId,
      propertyId: data.propertyId,
      agentUserId: data.userId,
      localInput: data.scheduledLocal || data.date || null,
      timeZoneInput: data.scheduledTimeZone || null,
      resolvedAgentTimeZone: resolvedAgentTimeZone.timeZone,
      resolvedTimeZoneSource: resolvedAgentTimeZone.source,
      parsedSource: parsedSchedule.source,
      parsedScheduledLocal: parsedSchedule.scheduledLocal,
      parsedUtc: parsedSchedule.utcDate.toISOString(),
    });
  } catch (error) {
    console.warn('[viewing_datetime_error]', {
      operation: 'create',
      contactId: data.contactId,
      propertyId: data.propertyId,
      agentUserId: data.userId,
      localInput: data.scheduledLocal || data.date || null,
      timeZoneInput: data.scheduledTimeZone || null,
      resolvedAgentTimeZone: resolvedAgentTimeZone.timeZone,
      bucket: getViewingDateTimeTelemetryBucket(error),
      error: error instanceof Error ? error.message : String(error),
    });

    return {
      success: false,
      message: toViewingDateTimeErrorMessage(error),
    };
  }

  try {
    const endAt = new Date(parsedSchedule.utcDate.getTime() + data.duration * 60 * 1000);
    const availability = await validateViewingScheduleAvailability({
      userId: data.userId,
      contactId: data.contactId || null,
      propertyId: data.propertyId || null,
      status: data.status,
      startAt: parsedSchedule.utcDate,
      endAt,
    });
    if (!availability.ok) {
      return { success: false, message: availability.message };
    }

    const viewingResult = await db.viewing.create({
      data: {
        // @ts-ignore: Prisma types cache might not reflect the optional schema change yet
        contactId: data.contactId || null,
        // @ts-ignore: Prisma types cache might not reflect the optional schema change yet
        propertyId: data.propertyId || null,
        userId: data.userId,
        date: parsedSchedule.utcDate,
        scheduledTimeZone: parsedSchedule.scheduledTimeZone,
        scheduledLocal: parsedSchedule.scheduledLocal,
        notes: data.notes,
        title: data.title || null,
        description: data.description || null,
        location: data.location || null,
        duration: data.duration,
        endAt,
        status: data.status,
      }
    });

    if (data.contactId) {
      // Fetch property reference for logging
      let propertyRef = 'Unknown Property';
      if (data.propertyId) {
        const propertyForLog = await db.property.findUnique({ where: { id: data.propertyId }, select: { reference: true, title: true } });
        propertyRef = propertyForLog?.reference || propertyForLog?.title || 'Unknown Property';
      }

      // Log Viewing Added
      await logContactHistory(db, data.contactId, internalUserId, 'VIEWING_ADDED', {
        property: propertyRef,
        date: parsedSchedule.utcDate.toISOString(),
        scheduledLocal: parsedSchedule.scheduledLocal,
        timeZone: parsedSchedule.scheduledTimeZone,
        notes: data.notes,
      });

      await syncContactInspectedPropertiesFromViewings(db, data.contactId);
    }

    if (data.propertyId) {
      revalidatePath(`/admin/properties/${data.propertyId}`);
    }
    revalidatePath('/admin/contacts');

    return {
      success: true,
      message: 'Viewing scheduled successfully!',
    };
  } catch (error: any) {
    console.error('Failed to create viewing:', error);
    return { success: false, message: `Failed to create viewing: ${error?.message || String(error)}` };
  }
}

export async function updateViewing(
  prevState: any,
  formData: FormData
) {
    await assertCrmActionAllowed("contacts/actions.ts", "updateViewing");
  const viewingId = formData.get('viewingId') as string;
  const validatedFields = viewingSchema.safeParse({
    locationId: formData.get('locationId'),
    contactId: formData.get('contactId') || undefined,
    propertyId: formData.get('propertyId') || undefined,
    userId: formData.get('userId'),
    status: formData.get('status') || 'scheduled',
    date: formData.get('date') || undefined,
    scheduledAtIso: formData.get('scheduledAtIso') || undefined,
    scheduledLocal: formData.get('scheduledLocal') || undefined,
    scheduledTimeZone: formData.get('scheduledTimeZone') || undefined,
    notes: formData.get('notes') || undefined,
    title: formData.get('title') || undefined,
    description: formData.get('description') || undefined,
    location: formData.get('location') || undefined,
    duration: formData.get('duration') || 30,
  });

  if (!validatedFields.success || !viewingId) {
    return {
      errors: validatedFields.error?.flatten().fieldErrors,
      message: 'Missing Fields or ID. Failed to Update Viewing.',
      success: false,
    };
  }

  if (!validatedFields.data.date && !validatedFields.data.scheduledAtIso && !validatedFields.data.scheduledLocal) {
    return {
      message: 'Date is required to update viewing.',
      success: false,
    };
  }

  const { userId: currentUserId } = await auth();
  if (!currentUserId) return { success: false, message: 'Unauthorized' };

  // Resolve internal user ID for history logging
  const dbUser = await db.user.findUnique({ where: { clerkId: currentUserId }, select: { id: true } });
  const internalUserId = dbUser?.id || null;

  const resolvedAgentTimeZone = await resolveViewingAgentTimeZone({
    agentUserId: validatedFields.data.userId,
    locationId: validatedFields.data.locationId,
  });
  if (!resolvedAgentTimeZone.ok) {
    return { success: false, message: resolvedAgentTimeZone.message };
  }

  let parsedSchedule;
  try {
    if (validatedFields.data.scheduledTimeZone && validatedFields.data.scheduledTimeZone !== resolvedAgentTimeZone.timeZone) {
      console.warn('[viewing_datetime_timezone_mismatch]', {
        operation: 'update',
        viewingId,
        contactId: validatedFields.data.contactId,
        propertyId: validatedFields.data.propertyId,
        agentUserId: validatedFields.data.userId,
        scheduledTimeZoneInput: validatedFields.data.scheduledTimeZone,
        resolvedAgentTimeZone: resolvedAgentTimeZone.timeZone,
      });
    }

    parsedSchedule = parseViewingDateTimeInput({
      scheduledLocal: validatedFields.data.scheduledLocal || null,
      scheduledAtIso: validatedFields.data.scheduledAtIso || validatedFields.data.date || null,
      scheduledTimeZone: resolvedAgentTimeZone.timeZone,
      agentTimeZone: resolvedAgentTimeZone.timeZone,
    });

    console.info('[viewing_datetime_parse]', {
      operation: 'update',
      viewingId,
      contactId: validatedFields.data.contactId,
      propertyId: validatedFields.data.propertyId,
      agentUserId: validatedFields.data.userId,
      localInput: validatedFields.data.scheduledLocal || validatedFields.data.date || null,
      timeZoneInput: validatedFields.data.scheduledTimeZone || null,
      resolvedAgentTimeZone: resolvedAgentTimeZone.timeZone,
      resolvedTimeZoneSource: resolvedAgentTimeZone.source,
      parsedSource: parsedSchedule.source,
      parsedScheduledLocal: parsedSchedule.scheduledLocal,
      parsedUtc: parsedSchedule.utcDate.toISOString(),
    });
  } catch (error) {
    console.warn('[viewing_datetime_error]', {
      operation: 'update',
      viewingId,
      contactId: validatedFields.data.contactId,
      propertyId: validatedFields.data.propertyId,
      agentUserId: validatedFields.data.userId,
      localInput: validatedFields.data.scheduledLocal || validatedFields.data.date || null,
      timeZoneInput: validatedFields.data.scheduledTimeZone || null,
      resolvedAgentTimeZone: resolvedAgentTimeZone.timeZone,
      bucket: getViewingDateTimeTelemetryBucket(error),
      error: error instanceof Error ? error.message : String(error),
    });

    return {
      success: false,
      message: toViewingDateTimeErrorMessage(error),
    };
  }

  try {
    const endAt = new Date(parsedSchedule.utcDate.getTime() + validatedFields.data.duration * 60 * 1000);
    const availability = await validateViewingScheduleAvailability({
      viewingId,
      userId: validatedFields.data.userId,
      contactId: validatedFields.data.contactId || null,
      propertyId: validatedFields.data.propertyId || null,
      status: validatedFields.data.status,
      startAt: parsedSchedule.utcDate,
      endAt,
    });
    if (!availability.ok) {
      return { success: false, message: availability.message };
    }

    await db.viewing.update({
      where: { id: viewingId },
      data: {
        syncVersion: { increment: 1 },
        date: parsedSchedule.utcDate,
        scheduledTimeZone: parsedSchedule.scheduledTimeZone,
        scheduledLocal: parsedSchedule.scheduledLocal,
        userId: validatedFields.data.userId,
        status: validatedFields.data.status,
        // @ts-ignore: Prisma types cache might not reflect the optional schema change yet
        contactId: validatedFields.data.contactId || null,
        // @ts-ignore: Prisma types cache might not reflect the optional schema change yet
        propertyId: validatedFields.data.propertyId || null,
        notes: validatedFields.data.notes,
        title: validatedFields.data.title || null,
        description: validatedFields.data.description || null,
        location: validatedFields.data.location || null,
        duration: validatedFields.data.duration,
        endAt,
      }
    });

    // Log Viewing Updated
    // We need contactId here, but it's in formData as optional/string. The schema validates it.
    // However, the updateViewing function doesn't seem to have contactId easily available from the update result?
    // The schema validation allows extracting it.
    const contactId = validatedFields.data.contactId;
    if (contactId) {
      let propertyRef = 'Unknown Property';
      if (validatedFields.data.propertyId) {
        const propertyForLog = await db.property.findUnique({ where: { id: validatedFields.data.propertyId }, select: { reference: true, title: true } });
        propertyRef = propertyForLog?.reference || propertyForLog?.title || 'Unknown Property';
      }

      await logContactHistory(db, contactId, internalUserId, 'VIEWING_UPDATED', {
        property: propertyRef,
        date: parsedSchedule.utcDate.toISOString(),
        scheduledLocal: parsedSchedule.scheduledLocal,
        timeZone: parsedSchedule.scheduledTimeZone,
        notes: validatedFields.data.notes,
      });

      await syncContactInspectedPropertiesFromViewings(db, contactId);
    }

    revalidatePath('/admin/contacts');
    return { success: true, message: 'Viewing updated successfully.' };
  } catch (e: any) {
    console.error(e);
    return { success: false, message: `Failed to update viewing: ${e?.message || String(e)}` };
  }
}

export async function deleteViewing(viewingId: string) {
    await assertCrmActionAllowed("contacts/actions.ts", "deleteViewing");
  const { userId } = await auth();
  if (!userId) return { success: false, message: 'Unauthorized' };

  try {
    const existingViewing = await db.viewing.findUnique({
      where: { id: viewingId },
      select: { contactId: true, propertyId: true }
    });
    if (!existingViewing) {
      return { success: false, message: 'Viewing not found.' };
    }

    await db.viewing.delete({ where: { id: viewingId } });
    if (existingViewing.contactId) {
      await syncContactInspectedPropertiesFromViewings(db, existingViewing.contactId);
    }
    if (existingViewing.propertyId) {
      revalidatePath(`/admin/properties/${existingViewing.propertyId}`);
    }
    revalidatePath('/admin/contacts');
    return { success: true, message: 'Viewing deleted.' };
  } catch (e) {
    return { success: false, message: 'Failed to delete viewing.' };
  }
}

async function getViewingMutationContext(viewingId: string, clerkUserId: string) {
  const existingViewing = await db.viewing.findUnique({
    where: { id: viewingId },
    select: {
      id: true,
      status: true,
      contactId: true,
      propertyId: true,
      date: true,
      scheduledLocal: true,
      scheduledTimeZone: true,
      contact: { select: { locationId: true } },
      property: { select: { locationId: true, reference: true, title: true } },
    }
  });

  if (!existingViewing) {
    return { ok: false as const, message: 'Viewing not found.' };
  }

  const accessLocationId = existingViewing.contact?.locationId || existingViewing.property?.locationId || null;
  if (!accessLocationId || !(await verifyUserHasAccessToLocation(clerkUserId, accessLocationId))) {
    return { ok: false as const, message: 'Unauthorized' };
  }

  return { ok: true as const, viewing: existingViewing };
}

function revalidateViewingMutationPaths(viewing: { propertyId?: string | null }) {
  if (viewing.propertyId) {
    revalidatePath(`/admin/properties/${viewing.propertyId}`);
  }
  revalidatePath('/admin/contacts');
}

export async function updateViewingStatus(
  viewingId: string,
  status: z.infer<typeof viewingStatusSchema>,
  reason?: string | null
) {
    await assertCrmActionAllowed("contacts/actions.ts", "updateViewingStatus");
  const parsed = z.object({
    viewingId: z.string().min(1),
    status: viewingStatusSchema,
    reason: z.string().trim().max(500).optional().nullable(),
  }).safeParse({ viewingId, status, reason });

  if (!parsed.success) {
    return { success: false, message: 'Invalid viewing status update.' };
  }

  const { userId } = await auth();
  if (!userId) return { success: false, message: 'Unauthorized' };

  const dbUser = await db.user.findUnique({ where: { clerkId: userId }, select: { id: true } });
  const internalUserId = dbUser?.id || null;

  try {
    const context = await getViewingMutationContext(parsed.data.viewingId, userId);
    if (!context.ok) {
      return { success: false, message: context.message };
    }
    const existingViewing = context.viewing;

    await db.viewing.update({
      where: { id: parsed.data.viewingId },
      data: {
        status: parsed.data.status,
        syncVersion: { increment: 1 },
      }
    });

    if (existingViewing.contactId) {
      await logContactHistory(db, existingViewing.contactId, internalUserId, 'VIEWING_STATUS_UPDATED', {
        viewingId: existingViewing.id,
        previousStatus: existingViewing.status,
        status: parsed.data.status,
        reason: parsed.data.reason || null,
        property: existingViewing.property?.reference || existingViewing.property?.title || null,
        date: existingViewing.date.toISOString(),
        scheduledLocal: existingViewing.scheduledLocal,
        timeZone: existingViewing.scheduledTimeZone,
      });
    }

    revalidateViewingMutationPaths(existingViewing);

    return { success: true, message: 'Viewing status updated.' };
  } catch (error: any) {
    console.error('Failed to update viewing status:', error);
    return { success: false, message: `Failed to update viewing status: ${error?.message || String(error)}` };
  }
}

const viewingFeedbackSchema = z.object({
  viewingId: z.string().min(1),
  overallRating: z.coerce.number().int().min(1).max(5).optional().nullable(),
  interestedInOffer: z.enum(['yes', 'no', 'maybe', 'unknown']).default('unknown'),
  liked: z.string().trim().max(1000).optional().nullable(),
  disliked: z.string().trim().max(1000).optional().nullable(),
  comments: z.string().trim().max(2000).optional().nullable(),
});

export async function updateViewingFeedback(input: z.input<typeof viewingFeedbackSchema>) {
    await assertCrmActionAllowed("contacts/actions.ts", "updateViewingFeedback");
  const parsed = viewingFeedbackSchema.safeParse(input || {});

  if (!parsed.success) {
    return { success: false, message: 'Invalid viewing feedback.' };
  }

  const { userId } = await auth();
  if (!userId) return { success: false, message: 'Unauthorized' };

  const dbUser = await db.user.findUnique({ where: { clerkId: userId }, select: { id: true } });
  const internalUserId = dbUser?.id || null;

  try {
    const context = await getViewingMutationContext(parsed.data.viewingId, userId);
    if (!context.ok) {
      return { success: false, message: context.message };
    }
    const existingViewing = context.viewing;

    const feedback = {
      overallRating: parsed.data.overallRating || null,
      interestedInOffer: parsed.data.interestedInOffer,
      liked: parsed.data.liked || null,
      disliked: parsed.data.disliked || null,
      comments: parsed.data.comments || null,
      recordedAt: new Date().toISOString(),
      recordedByUserId: internalUserId,
    };

    await db.viewing.update({
      where: { id: parsed.data.viewingId },
      data: {
        feedback,
        feedbackReceived: true,
        syncVersion: { increment: 1 },
      }
    });

    if (existingViewing.contactId) {
      await logContactHistory(db, existingViewing.contactId, internalUserId, 'VIEWING_FEEDBACK_UPDATED', {
        viewingId: existingViewing.id,
        property: existingViewing.property?.reference || existingViewing.property?.title || null,
        date: existingViewing.date.toISOString(),
        scheduledLocal: existingViewing.scheduledLocal,
        timeZone: existingViewing.scheduledTimeZone,
        feedback,
      });
    }

    revalidateViewingMutationPaths(existingViewing);

    return { success: true, message: 'Viewing feedback saved.' };
  } catch (error: any) {
    console.error('Failed to update viewing feedback:', error);
    return { success: false, message: `Failed to update viewing feedback: ${error?.message || String(error)}` };
  }
}

async function verifyViewingReminderAccess(viewingId: string) {
  const { userId } = await auth();
  if (!userId) {
    return { ok: false as const, error: 'Unauthorized' };
  }

  const context = await getViewingReminderContext(viewingId);
  if (!context) {
    return { ok: false as const, error: 'Viewing not found' };
  }

  if (!context.locationId) {
    return { ok: false as const, error: 'Viewing location context is missing' };
  }

  const hasAccess = await verifyUserHasAccessToLocation(userId, context.locationId);
  if (!hasAccess) {
    return { ok: false as const, error: 'Unauthorized' };
  }

  return { ok: true as const, context };
}

export async function generateViewingReminderDraftAction(
  viewingId: string,
  audience: ViewingReminderAudience
) {
    await assertCrmActionAllowed("contacts/actions.ts", "generateViewingReminderDraftAction");
  const access = await verifyViewingReminderAccess(viewingId);
  if (!access.ok) {
    return { success: false as const, error: access.error };
  }

  try {
    const result = await generateViewingReminderDraft({
      viewingId,
      audience,
      context: access.context,
      markGenerated: true,
    });

    revalidatePath('/admin/contacts');
    return {
      success: true as const,
      ...result,
    };
  } catch (error: any) {
    return {
      success: false as const,
      error: error?.message || 'Failed to generate viewing reminder draft.',
    };
  }
}

export async function queueViewingLeadRemindersAction(viewingId: string) {
    await assertCrmActionAllowed("contacts/actions.ts", "queueViewingLeadRemindersAction");
  const access = await verifyViewingReminderAccess(viewingId);
  if (!access.ok) {
    return { success: false as const, error: access.error };
  }

  try {
    const result = await queueDefaultViewingLeadReminders(viewingId);
    revalidatePath('/admin/contacts');
    return result;
  } catch (error: any) {
    return {
      success: false as const,
      error: error?.message || 'Failed to queue viewing lead reminders.',
    };
  }
}

export async function checkPropertyOwnerEmail(propertyId: string) {
    await assertCrmActionAllowed("contacts/actions.ts", "checkPropertyOwnerEmail");
  try {
    const access = await getActiveContactsAccess();
    if (!access) return { hasEmail: false };
    const property = await db.property.findFirst({
      where: { id: propertyId, locationId: access.locationId }, select: { id: true },
    });
    if (!property) return { hasEmail: false };
    const ownerRole = await db.contactPropertyRole.findFirst({
      where: {
        propertyId: propertyId,
        role: 'owner', // using lower-case per contact stats
        contact: { ...buildContactManageWhere(access), email: { not: null } }
      },
      include: {
        contact: {
          select: { email: true }
        }
      }
    });

    // Also check "Owner" title case just in case of data inconsistencies
    const ownerRoleTitle = !ownerRole ? await db.contactPropertyRole.findFirst({
      where: {
        propertyId: propertyId,
        role: 'Owner',
        contact: { ...buildContactManageWhere(access), email: { not: null } }
      }
    }) : null;

    const hasEmail = !!ownerRole || !!ownerRoleTitle;
    return { hasEmail };
  } catch (e) {
    console.error(e);
    return { hasEmail: false };
  }
}

export async function deleteContact(
  contactId: string,
  options?: {
    deleteFromGhl?: boolean;
    deleteFromGoogle?: boolean;
  }
) {
    await assertCrmActionAllowed("contacts/actions.ts", "deleteContact");
  const access = await getActiveContactsAccess();
  if (!access) return { success: false, message: 'Unauthorized' };
  const { userId, locationId } = access;

  try {
    const contact = await db.contact.findFirst({
      where: { id: contactId, ...buildContactManageWhere(access) },
      select: {
        locationId: true,
        ghlContactId: true,
        googleContactId: true
      }
    });
    if (!contact) return { success: false, message: 'Contact not found' };

    // 1. Delete from GoHighLevel
    if (options?.deleteFromGhl && contact.ghlContactId) {
      const location = await db.location.findUnique({
        where: { id: contact.locationId },
        select: { ghlLocationId: true }
      });
      if (location?.ghlLocationId) {
        const { deleteContactFromGHL } = await import('@/lib/ghl/stakeholders');
        await deleteContactFromGHL(location.ghlLocationId, contact.ghlContactId);
      }
    }

    // 2. Delete from Google Contacts
    if (options?.deleteFromGoogle && contact.googleContactId) {
      const user = await db.user.findUnique({
        where: { clerkId: userId },
        select: { id: true, googleSyncEnabled: true }
      });

      // Only allow if user has Google Sync enabled (implicit auth check)
      if (user?.googleSyncEnabled) {
        const { deleteContactFromGoogle } = await import('@/lib/google/people');
        await deleteContactFromGoogle(user.id, contact.googleContactId);
      }
    }

    await db.$transaction(async (tx) => {
      // Delete Roles
      await tx.contactPropertyRole.deleteMany({ where: { contactId } });
      await tx.contactCompanyRole.deleteMany({ where: { contactId } });

      // Delete Viewings
      await tx.viewing.deleteMany({ where: { contactId } });

      // Delete Swipes
      await tx.propertySwipe.deleteMany({ where: { contactId } });

      // Unlink Sessions
      await tx.swipeSession.updateMany({
        where: { contactId },
        data: { contactId: null }
      });

      // Delete Contact
      await tx.contact.delete({ where: { id: contactId } });
    });

    revalidatePath('/admin/contacts');
    return { success: true, message: 'Contact deleted successfully.' };
  } catch (e) {
    console.error('Delete Contact Error:', e);
    return { success: false, message: 'Failed to delete contact.' };
  }
}

export async function addContactHistoryEntry(contactId: string, entry: string, date: string) {
    await assertCrmActionAllowed("contacts/actions.ts", "addContactHistoryEntry");
  try {
    const access = await getActiveContactsAccess();
    if (!access) return { success: false, message: 'Unauthorized' };
    const contact = await db.contact.findFirst({
      where: { id: contactId, ...buildContactManageWhere(access) },
      select: { id: true },
    });
    if (!contact) return { success: false, message: 'Contact not found' };

    await logContactHistory(db, contactId, access.internalUserId, 'MANUAL_ENTRY', { entry, date });

    revalidatePath('/admin/contacts');
    return { success: true, message: 'Entry added to history.' };
  } catch (error) {
    console.error('Failed to add history entry:', error);
    return { success: false, message: 'Failed to add entry.' };
  }
}

async function resolveManualActivityActor() {
  const access = await getActiveContactsAccess();
  if (!access) return { error: 'Unauthorized' as const };
  const [location, user] = await Promise.all([
    db.location.findUnique({ where: { id: access.locationId } }),
    db.user.findUnique({ where: { id: access.internalUserId }, select: { id: true, name: true, email: true } }),
  ]);

  if (!location?.id) return { error: 'Location not found' as const };
  if (!user) return { error: 'User not found' as const };
  return { access, location, user };
}

function invalidateManualActivityReads(contactId: string, conversationIds: string[]) {
  revalidatePath('/admin/contacts');
  revalidatePath(`/admin/contacts/${contactId}/view`);
  revalidateTag('conversations:list');
  revalidateTag('conversations:workspace');
  revalidateTag('conversations:workspace:core');
  revalidateTag('conversations:workspace:sidebar');
  for (const conversationId of conversationIds) {
    revalidatePath(`/admin/conversations?id=${encodeURIComponent(conversationId)}`);
  }
}

function publishManualActivityMutation(args: {
  locationId: string;
  conversationIds: string[];
  type: 'activity.updated' | 'activity.deleted';
  payload: Record<string, unknown>;
}) {
  for (const conversationId of args.conversationIds) {
    void publishConversationRealtimeEvent({
      locationId: args.locationId,
      conversationId,
      type: args.type,
      payload: args.payload,
    });
  }
}

function queueRequirementRefreshForEditedManualActivity(args: {
  locationId: string;
  contactId: string;
  conversationIds: string[];
  historyId: string;
  actorUserId: string;
}) {
  after(async () => {
    try {
      const { queueRequirementProposalForNewActivity } = await import('@/lib/ai/requirements-intelligence/service');
      queueRequirementProposalForNewActivity({
        locationId: args.locationId,
        contactId: args.contactId,
        conversationId: args.conversationIds[0] || null,
        sourceType: 'activity_note',
        sourceIds: [args.historyId],
        actorUserId: args.actorUserId,
      });
    } catch (error) {
      console.error('[manual-activity-entry] Failed to queue requirement refresh:', error);
    }
  });
}

export async function updateManualActivityEntry(historyId: string, entry: string, dateIso: string) {
    await assertCrmActionAllowed("contacts/actions.ts", "updateManualActivityEntry");
  const actor = await resolveManualActivityActor();
  if ('error' in actor) return { success: false, message: actor.error };

  try {
    const allowed = await db.contactHistory.findFirst({
      where: { id: historyId, contact: buildContactManageWhere(actor.access) },
      select: { id: true },
    });
    if (!allowed) return { success: false, message: 'Activity not found' };
    const result = await updateManualActivityEntryRow({
      db,
      historyId,
      locationId: actor.location.id,
      actor: actor.user,
      entry,
      dateIso,
    });

    invalidateManualActivityReads(result.history.contactId, result.conversationIds);
    publishManualActivityMutation({
      locationId: actor.location.id,
      conversationIds: result.conversationIds,
      type: 'activity.updated',
      payload: { activityEntry: result.activityEntry },
    });
    queueRequirementRefreshForEditedManualActivity({
      locationId: actor.location.id,
      contactId: result.history.contactId,
      conversationIds: result.conversationIds,
      historyId: result.history.id,
      actorUserId: actor.user.id,
    });

    return { success: true, activityEntry: result.activityEntry };
  } catch (error: any) {
    console.error('Failed to update manual activity entry:', error);
    return { success: false, message: error?.message || 'Failed to update entry.' };
  }
}

export async function deleteManualActivityEntry(historyId: string, reason?: string) {
    await assertCrmActionAllowed("contacts/actions.ts", "deleteManualActivityEntry");
  const actor = await resolveManualActivityActor();
  if ('error' in actor) return { success: false, message: actor.error };

  try {
    const allowed = await db.contactHistory.findFirst({
      where: { id: historyId, contact: buildContactManageWhere(actor.access) },
      select: { id: true },
    });
    if (!allowed) return { success: false, message: 'Activity not found' };
    const result = await deleteManualActivityEntryRow({
      db,
      historyId,
      locationId: actor.location.id,
      actor: actor.user,
      reason,
    });

    invalidateManualActivityReads(result.contactId, result.conversationIds);
    publishManualActivityMutation({
      locationId: actor.location.id,
      conversationIds: result.conversationIds,
      type: 'activity.deleted',
      payload: { activityId: result.activityId },
    });

    return { success: true, activityId: result.activityId };
  } catch (error: any) {
    console.error('Failed to delete manual activity entry:', error);
    return { success: false, message: error?.message || 'Failed to delete entry.' };
  }
}

export async function getContactDetails(contactId: string) {
    await assertCrmActionAllowed("contacts/actions.ts", "getContactDetails");
  const access = await getActiveContactsAccess();
  if (!access) return null;
  const { userId, locationId } = access;

  const contact = await db.contact.findFirst({
    where: { id: contactId, ...buildContactVisibilityWhere(access, 'location') },
    include: {
      propertyRoles: {
        where: { property: { locationId } },
        include: {
          property: { select: { id: true, title: true, reference: true } }
        }
      },
      companyRoles: {
        where: { company: { locationId } },
        include: {
          company: { select: { id: true, name: true } }
        }
      },
      viewings: {
        where: { property: { locationId } },
        include: {
          property: { select: { id: true, title: true, reference: true, unitNumber: true } },
          user: { select: { id: true, name: true } }
        },
        orderBy: { date: 'desc' }
      }
    }
  });

  if (!contact) return null;

  const languageProfiles = await (db as any).contactLanguage.findMany({
    where: { contactId: contact.id },
    select: { language: true, confidence: true, source: true },
    orderBy: [{ lastSeenAt: 'desc' }, { language: 'asc' }],
  }).catch(() => []);

  const leadSources = await db.leadSource.findMany({
    where: { locationId: contact.locationId, isActive: true },
    select: { name: true },
    orderBy: { name: 'asc' }
  });

  // Collect Property IDs for mapping names
  const propertyIds = new Set<string>();
  contact.propertiesInterested?.forEach(id => propertyIds.add(id));
  contact.propertiesInspected?.forEach(id => propertyIds.add(id));
  contact.propertiesEmailed?.forEach(id => propertyIds.add(id));
  contact.propertiesMatched?.forEach(id => propertyIds.add(id));

  let propertyMap: Record<string, string> = {};
  if (propertyIds.size > 0) {
    const properties = await db.property.findMany({
      where: { id: { in: Array.from(propertyIds) }, locationId },
      select: { id: true, title: true, reference: true, unitNumber: true }
    });
    properties.forEach(p => {
      propertyMap[p.id] = p.unitNumber ? `[${p.unitNumber}] ${p.title}` : (p.reference || p.title);
    });
  }

  // Collect User IDs (Agent)
  const userIds = new Set<string>();
  if (contact.assignedUserId) userIds.add(contact.assignedUserId);

  let userMap: Record<string, string> = {};
  if (userIds.size > 0) {
    const users = await db.user.findMany({
      where: {
        id: { in: Array.from(userIds) },
        locations: { some: { id: locationId } },
        locationRoles: { some: { locationId } },
      },
      select: { id: true, name: true, email: true }
    });
    users.forEach(u => {
      userMap[u.id] = u.name || u.email;
    });
  }

  // Check Outlook Connection
  const { getOutlookStatusAction } = await import('./outlook-actions');
  const outlookStatus = await getOutlookStatusAction();
  const isOutlookConnected = outlookStatus.connected;

  // Check Google connection (User-level)
  const dbUser = await db.user.findUnique({
    where: { clerkId: userId },
    select: { id: true, googleSyncEnabled: true }
  });
  const isGoogleConnected = !!(dbUser?.googleSyncEnabled && await hasGoogleTokens(dbUser.id));

  // Check GHL connection (Location-level)
  const locationObj = await db.location.findUnique({
    where: { id: contact.locationId },
    select: { ghlAccessToken: true }
  });
  const isGhlConnected = !!locationObj?.ghlAccessToken;

  return {
    contact: {
      ...contact,
      languageProfiles,
      viewings: contact.viewings.map(v => ({
        ...v,
        date: v.date.toISOString(),
        createdAt: v.createdAt.toISOString(),
        updatedAt: v.updatedAt.toISOString(),
      }))
    },
    propertyMap,
    userMap,
    leadSources: leadSources.map(s => s.name),
    canManage: canManageContact(access, contact.assignedUserId),
    isOutlookConnected,
    isGoogleConnected,
    isGhlConnected
  };
}



export async function unlinkGoogleContact(contactId: string, options?: { skipRevalidate?: boolean }) {
    await assertCrmActionAllowed("contacts/actions.ts", "unlinkGoogleContact");
  const access = await getActiveContactsAccess();
  if (!access) return { success: false, message: 'Unauthorized' };

  try {
    const contact = await db.contact.findFirst({ where: { id: contactId, ...buildContactManageWhere(access) }, select: { id: true } });
    if (!contact) return { success: false, message: 'Contact not found' };
    await db.contact.update({
      where: { id: contact.id },
      data: {
        googleContactId: null,
        googleContactUpdatedAt: null,
        error: null
      }
    });
    if (!options?.skipRevalidate) revalidatePath('/admin/contacts');
    const syncState = await db.contact.findUnique({
      where: { id: contactId },
      select: { googleContactId: true, lastGoogleSync: true, googleContactUpdatedAt: true, error: true }
    });
    return { success: true, message: 'Contact unlinked from Google.', syncState };
  } catch (error: any) {
    return { success: false, message: 'Failed to unlink: ' + error.message };
  }
}

export async function verifyAndHealContact(contactId: string, error: string | null) {
    await assertCrmActionAllowed("contacts/actions.ts", "verifyAndHealContact");
  if (!error?.includes('Link broken') && !error?.includes('not found')) return;

  const access = await getActiveContactsAccess();
  if (!access) return;
  const contact = await db.contact.findFirst({ where: { id: contactId, ...buildContactManageWhere(access) }, select: { id: true } });
  if (!contact) return;

  // Check connection
  const user = await db.user.findUnique({
    where: { clerkId: access.userId },
    select: { id: true, googleSyncEnabled: true }
  });

  if (user?.googleSyncEnabled && await hasGoogleTokens(user.id, { requireRefreshToken: true })) {
    console.log(`[Auto-Heal] broken link detected for contact ${contactId}. Attempting recovery...`);
    // This sync call will trigger the self-healing logic in people.ts (search & re-link)
    const { syncContactToGoogle } = await import('@/lib/google/people');
    await syncContactToGoogle(user.id, contactId).catch(e => console.error('[Auto-Heal] Failed:', e));
    revalidatePath(`/admin/contacts/${contactId}/view`);
  }
}

export async function searchContactsAction(query: string, requestedScope?: 'my' | 'location', inboxLocationId?: string) {
    await assertCrmActionAllowed("contacts/actions.ts", "searchContactsAction");
  const rawQuery = String(query || '').trim();
  if (rawQuery.length < 2) return [];

  const access = await getActiveContactsAccess(inboxLocationId);
  if (!access) return [];

  const queryLower = rawQuery.toLowerCase();
  const queryDigits = rawQuery.replace(/\D/g, '');
  const queryDigitsShort = queryDigits.length >= 7 ? queryDigits.slice(-10) : queryDigits;
  const looksLikeEmail = rawQuery.includes('@');
  const nameTokens = rawQuery
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);

  const orClauses: any[] = [
    { name: { contains: rawQuery, mode: 'insensitive' } },
    { firstName: { contains: rawQuery, mode: 'insensitive' } },
    { lastName: { contains: rawQuery, mode: 'insensitive' } },
    { email: { contains: rawQuery, mode: 'insensitive' } },
  ];

  if (queryDigits.length >= 4) {
    orClauses.push({ phone: { contains: queryDigitsShort } });
    if (queryDigits.length >= 7) {
      orClauses.push({ phone: { contains: queryDigits.slice(-7) } });
    }
  } else if (rawQuery.length >= 2) {
    orClauses.push({ phone: { contains: rawQuery } });
  }

  if (looksLikeEmail) {
    orClauses.push({ email: { startsWith: rawQuery, mode: 'insensitive' } });
  }

  if (nameTokens.length >= 2) {
    const first = nameTokens[0];
    const last = nameTokens.slice(1).join(' ');
    orClauses.push({
      AND: [
        { firstName: { contains: first, mode: 'insensitive' } },
        { lastName: { contains: last, mode: 'insensitive' } },
      ]
    });
    orClauses.push({
      AND: [
        { firstName: { contains: last, mode: 'insensitive' } },
        { lastName: { contains: first, mode: 'insensitive' } },
      ]
    });
    orClauses.push({
      AND: nameTokens.map((token) => ({ name: { contains: token, mode: 'insensitive' } }))
    });
  }

  const contacts = await db.contact.findMany({
    where: {
      ...buildContactVisibilityWhere(access, requestedScope),
      ...(inboxLocationId ? buildContactManageWhere(access) : {}),
      OR: orClauses,
    },
    take: 20,
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      name: true,
      firstName: true,
      lastName: true,
      phone: true,
      email: true,
      createdAt: true,
      location: { select: { name: true } },
      conversations: {
        orderBy: { lastMessageAt: 'desc' },
        take: 1,
        select: { id: true, ghlConversationId: true, status: true }
      }
    }
  });

  const normalizeName = (value: string | null | undefined) =>
    String(value || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();

  const normalizeDigits = (value: string | null | undefined) =>
    String(value || '').replace(/\D/g, '');

  const scored = contacts
    .map((contact) => {
      const email = String(contact.email || '').toLowerCase();
      const phoneDigits = normalizeDigits(contact.phone);
      const displayName = contact.name || [contact.firstName, contact.lastName].filter(Boolean).join(' ') || null;
      const fullName = normalizeName(displayName || [contact.firstName, contact.lastName].filter(Boolean).join(' '));
      const firstName = normalizeName(contact.firstName);
      const lastName = normalizeName(contact.lastName);

      let score = 0;
      let matchReason = 'Match';

      if (queryDigits.length >= 7 && phoneDigits) {
        if (phoneDigits === queryDigits) {
          score = Math.max(score, 120);
          matchReason = 'Exact phone';
        } else if (phoneDigits.endsWith(queryDigits)) {
          score = Math.max(score, 110);
          matchReason = 'Phone suffix';
        } else if (queryDigitsShort && phoneDigits.includes(queryDigitsShort)) {
          score = Math.max(score, 95);
          matchReason = 'Phone contains';
        }
      }

      if (looksLikeEmail && email) {
        if (email === queryLower) {
          score = Math.max(score, 115);
          matchReason = 'Exact email';
        } else if (email.startsWith(queryLower)) {
          score = Math.max(score, 92);
          matchReason = 'Email prefix';
        } else if (email.includes(queryLower)) {
          score = Math.max(score, 80);
          matchReason = 'Email contains';
        }
      } else if (!looksLikeEmail && email && email.includes(queryLower)) {
        score = Math.max(score, 55);
        matchReason = 'Email contains';
      }

      if (fullName) {
        if (fullName === queryLower) {
          score = Math.max(score, 105);
          matchReason = 'Exact name';
        } else if (fullName.startsWith(queryLower)) {
          score = Math.max(score, 88);
          matchReason = 'Name prefix';
        } else if (fullName.includes(queryLower)) {
          score = Math.max(score, 72);
          matchReason = 'Name contains';
        }
      }

      if (nameTokens.length >= 2) {
        const tokenMatchCount = nameTokens.filter((token) => {
          const t = normalizeName(token);
          return !!t && (fullName.includes(t) || firstName.includes(t) || lastName.includes(t));
        }).length;
        if (tokenMatchCount === nameTokens.length) {
          score = Math.max(score, 90);
          matchReason = 'Full name tokens';
        }
      }

      const latestConversation = contact.conversations?.[0] || null;

      return {
        id: contact.id,
        name: contact.name,
        firstName: contact.firstName,
        lastName: contact.lastName,
        phone: contact.phone,
        email: contact.email,
        location: contact.location,
        conversationId: latestConversation?.id || null,
        conversationStatus: latestConversation?.status || null,
        matchReason,
        _score: score,
        _createdAt: contact.createdAt?.getTime?.() || 0,
      };
    })
    .filter((row) => row._score > 0 || (!queryDigits && !looksLikeEmail))
    .sort((a, b) => {
      if (b._score !== a._score) return b._score - a._score;
      return b._createdAt - a._createdAt;
    })
    .slice(0, 12)
    .map(({ _score, _createdAt, ...row }) => row);

  return scored;
}

export type { MergeContactFieldChoices, MergeContactPreview };

export async function previewMergeContacts(sourceContactId: string, targetContactId: string): Promise<{
  success: boolean;
  message?: string;
  preview?: MergeContactPreview;
}> {
    await assertCrmActionAllowed("contacts/actions.ts", "previewMergeContacts");
  const access = await getActiveContactsAccess();
  if (!access) return { success: false, message: "Unauthorized" };
  if (!sourceContactId || !targetContactId || sourceContactId === targetContactId) {
    return { success: false, message: "Select two different contacts." };
  }

  const [source, target] = await Promise.all([
    db.contact.findFirst({
      where: { id: sourceContactId, ...buildContactManageWhere(access) },
      select: { locationId: true },
    }),
    db.contact.findFirst({
      where: { id: targetContactId, ...buildContactManageWhere(access) },
      select: { locationId: true },
    }),
  ]);
  if (!source) {
    const mergeHistory = await findMergeTargetForSource(db, sourceContactId);
    const accessibleMergeTarget = mergeHistory
      ? await db.contact.findFirst({
          where: { id: mergeHistory.contactId, ...buildContactManageWhere(access) },
          select: { id: true },
        })
      : null;

    return {
      success: false,
      message: accessibleMergeTarget
        ? `already_merged:${accessibleMergeTarget.id}`
        : "Contact not found"
    };
  }

  if (!target) return { success: false, message: "Contact not found" };
  if (source.locationId !== target.locationId) {
    return { success: false, message: "Contacts must belong to the same location." };
  }

  const preview = await buildMergeContactPreview(db, sourceContactId, targetContactId);
  if (!preview) return { success: false, message: "Contact not found" };
  if (preview.source.id === preview.target.id) return { success: false, message: "Select two different contacts." };

  return { success: true, preview };
}

export async function mergeContacts(
  sourceContactId: string,
  targetContactId: string,
  fieldChoices: MergeContactFieldChoices = {}
) {
    await assertCrmActionAllowed("contacts/actions.ts", "mergeContacts");
  const access = await getActiveContactsAccess();
  if (!access) return { success: false, message: "Unauthorized" };
  const userId = access.userId;

  // Resolve internal user ID & Google sync capability
  const dbUser = await db.user.findUnique({
    where: { clerkId: userId },
    select: { id: true, googleSyncEnabled: true }
  });
  const internalUserId = dbUser?.id || null;

  let targetConversationId: string | null = null;

  // Pre-transaction: Read source + target with all external IDs for post-merge cleanup
  const source = await db.contact.findFirst({ where: { id: sourceContactId, ...buildContactManageWhere(access) } });
  const target = await db.contact.findFirst({ where: { id: targetContactId, ...buildContactManageWhere(access) } });

  if (!source) {
    // Check if already merged
    const mergeHistory = await findMergeTargetForSource(db, sourceContactId);
    const accessibleMergeTarget = mergeHistory
      ? await db.contact.findFirst({
          where: { id: mergeHistory.contactId, ...buildContactManageWhere(access) },
          select: { id: true },
        })
      : null;

    return {
      success: false,
      message: accessibleMergeTarget
        ? `already_merged:${accessibleMergeTarget.id}`
        : "Contact not found"
    };
  }
  if (!target) return { success: false, message: "Contact not found" };
  if (source.locationId !== target.locationId) {
    return { success: false, message: "Contacts must belong to the same location." };
  }

  // Resolve location for GHL operations
  const location = await db.location.findUnique({
    where: { id: source.locationId },
    select: { id: true, ghlLocationId: true, ghlAccessToken: true }
  });

  try {
    await db.$transaction(async (tx) => {
      let conversationsMerged = 0;
      let messagesAffected = 0;
      const actualConversationEffects: ConversationMergeEffects[] = [];

      // 1. Transfer LID if target doesn't have one
      if (source.lid && !target.lid) {
        await tx.contact.update({
          where: { id: targetContactId },
          data: { lid: source.lid }
        });
      }

      // 2. Handle Conversations (Move or Merge)
      const sourceConvs = await tx.conversation.findMany({
        where: { contactId: sourceContactId },
        include: { _count: { select: { messages: true } } },
      });
      messagesAffected = sourceConvs.reduce((sum, conversation) => sum + conversation._count.messages, 0);

      for (const sourceConv of sourceConvs) {
        const targetConv = await tx.conversation.findUnique({
          where: {
            locationId_contactId: {
              locationId: sourceConv.locationId,
              contactId: targetContactId
            }
          }
        });

        if (targetConv) {
          conversationsMerged += 1;
          console.log(`[Merge] Merging conversation ${sourceConv.id} into ${targetConv.id}`);
          const mergeEffects = await mergeConversationIntoTarget({
            tx,
            sourceConversationId: sourceConv.id,
            targetConversationId: targetConv.id,
            sourceContactId,
            targetContactId,
          });
          actualConversationEffects.push(mergeEffects);
          await tx.conversation.delete({ where: { id: sourceConv.id } });
          targetConversationId = targetConv.id;
        } else {
          console.log(`[Merge] Moving conversation ${sourceConv.id} to contact ${targetContactId}`);
          await tx.conversation.update({
            where: { id: sourceConv.id },
            data: { contactId: targetContactId }
          });
          targetConversationId = sourceConv.id;
        }
      }
      const conversationsMoved = sourceConvs.length - conversationsMerged;

      if (!targetConversationId) {
        const existingTargetConv = await tx.conversation.findFirst({
          where: { contactId: targetContactId },
          orderBy: { lastMessageAt: 'desc' },
          select: { id: true }
        });
        targetConversationId = existingTargetConv?.id || null;
      }

      // 3-4. Transfer roles (skip duplicates due to unique constraints)
      const sourcePropertyRoles = await transferContactPropertyRoles({ tx, sourceContactId, targetContactId });
      const sourceCompanyRoles = await transferContactCompanyRoles({ tx, sourceContactId, targetContactId });

      // 5. Transfer Viewings
      const viewingsMoveResult = await tx.viewing.updateMany({
        where: { contactId: sourceContactId },
        data: { contactId: targetContactId }
      });

      // 6. Transfer Swipes
      const swipesMoveResult = await tx.propertySwipe.updateMany({
        where: { contactId: sourceContactId },
        data: { contactId: targetContactId }
      });

      // Unlink SwipeSessions (can't move due to potential uniqueness)
      await tx.swipeSession.updateMany({
        where: { contactId: sourceContactId },
        data: { contactId: null }
      });

      // 7. Fill blank fields and additive arrays on target from source
      const { fillData, tagsAdded } = prepareContactMergeFillData(source, target, fieldChoices);
      const { nonUniqueFillData, uniqueFillData } = splitContactMergeFillDataForSourceDelete(fillData);

      if (Object.keys(nonUniqueFillData).length > 0) {
        await tx.contact.update({
          where: { id: targetContactId },
          data: nonUniqueFillData
        });
      }

      const auditSummary = buildMergeAuditSummary({
        conversationsMoved,
        conversationsMerged,
        messagesAffected,
        actualConversationEffects,
        viewingsMoved: viewingsMoveResult.count,
        swipesMoved: swipesMoveResult.count,
        fillData,
        tagsAdded,
      });

      const sourceHistory = await tx.contactHistory.findMany({
        where: { contactId: sourceContactId },
        orderBy: { createdAt: 'asc' },
        select: {
          createdAt: true,
          userId: true,
          action: true,
          changes: true,
        },
      });

      if (sourceHistory.length > 0) {
        await tx.contactHistory.createMany({
          data: buildPreservedSourceHistoryRows({
            sourceHistory,
            sourceContactId,
            targetContactId,
            source,
          }),
        });
      }

      // 8. Delete Source Contact
      await tx.contact.delete({ where: { id: sourceContactId } });

      if (Object.keys(uniqueFillData).length > 0) {
        await tx.contact.update({
          where: { id: targetContactId },
          data: uniqueFillData
        });
      }

      // 9. Enhanced Audit Log
      await logContactHistory(tx, targetContactId, internalUserId, "MERGED_FROM", {
        sourceId: sourceContactId,
        sourceName: source.name,
        sourcePhone: source.phone,
        sourceEmail: source.email,
        sourceLid: source.lid,
        sourceGhlContactId: source.ghlContactId,
        sourceGoogleContactId: source.googleContactId,
        sourceOutlookContactId: source.outlookContactId,
        sourceSnapshot: buildSourceContactMergeSnapshot(source),
        fieldChoices,
        ...auditSummary,
        rolesTransferred: {
          propertyRoles: sourcePropertyRoles.length,
          companyRoles: sourceCompanyRoles.length,
        },
      });

      await enqueueContactSync(tx as Prisma.TransactionClient, {
        contactId: targetContactId,
        locationId: target.locationId,
        operation: 'update',
        payload: { preferredUserId: dbUser?.id }
      });
    });

    // Post-transaction: External system cleanup (fire-and-forget via after())
    after(() => {
      void Promise.allSettled([
        // A. Delete source from Google Contacts
        (async () => {
          if (source.googleContactId && dbUser?.id && dbUser.googleSyncEnabled) {
            try {
              const { deleteContactFromGoogle } = await import('@/lib/google/people');
              const deleted = await deleteContactFromGoogle(dbUser.id, source.googleContactId);
              console.log(`[Merge] ${deleted ? 'Deleted' : 'Failed to delete'} source Google contact ${source.googleContactId}`);
            } catch (err) {
              console.error('[Merge] Google delete failed:', err);
            }
          }
        })(),

        // B. Delete source from GHL
        (async () => {
          if (source.ghlContactId && location?.ghlLocationId) {
            try {
              const { deleteContactFromGHL } = await import('@/lib/ghl/stakeholders');
              const deleted = await deleteContactFromGHL(location.ghlLocationId, source.ghlContactId);
              console.log(`[Merge] ${deleted ? 'Deleted' : 'Failed to delete'} source GHL contact ${source.ghlContactId}`);
            } catch (err) {
              console.error('[Merge] GHL delete failed:', err);
            }
          }
        })(),
      ]).catch(err => console.error('[Merge] External cleanup error:', err));
    });

    revalidatePath('/admin/contacts');
    revalidatePath('/admin/conversations');
    return { success: true, message: "Merged successfully", targetContactId, targetConversationId };
  } catch (error: any) {
    console.error("Merge error:", error);
    return { success: false, message: error.message };
  }
}

export async function updateContactStage(contactId: string, newStage: string) {
    await assertCrmActionAllowed("contacts/actions.ts", "updateContactStage");
  if (!LEAD_STAGES.includes(newStage as any)) return { success: false, error: 'Invalid contact stage' };
  const access = await getActiveContactsAccess();
  if (!access) return { success: false, error: 'Unauthorized' };
  const { userId, locationId } = access;

  const dbUser = await db.user.findUnique({ where: { clerkId: userId }, select: { id: true } });
  const contact = await db.contact.findFirst({
    where: { id: contactId, ...buildContactManageWhere(access) },
    select: { leadStage: true, locationId: true }
  });

  if (!contact) return { success: false, error: 'Contact not found' };

  await db.$transaction(async (tx) => {
    await tx.contact.update({
      where: { id: contactId },
      data: { leadStage: newStage },
    });

    await logContactHistory(tx, contactId, dbUser?.id || null, 'STAGE_CHANGED', [
      { field: 'leadStage', old: contact.leadStage, new: newStage }
    ]);
  });

  revalidatePath('/admin/contacts');
  return { success: true };
}

/**
 * Save a contact from a shared WhatsApp contact card into the CRM.
 * If a contact with a matching phone already exists, returns the existing contact.
 */
export async function saveSharedContact(params: {
  locationId: string;
  displayName: string;
  phoneNumber?: string | null;
  email?: string | null;
  organization?: string | null;
}): Promise<{
  success: boolean;
  contactId?: string;
  isNew?: boolean;
  name?: string;
  error?: string;
}> {
    await assertCrmActionAllowed("contacts/actions.ts", "saveSharedContact");
  let recoveryAccess: Awaited<ReturnType<typeof getActiveContactsAccess>> = null;
  let resolvedLocationId: string | null = null;
  try {
    const { userId } = await auth();
    if (!userId) {
      return { success: false, error: 'Unauthorized' };
    }

    const location = await db.location.findFirst({
      where: {
        OR: [
          { id: params.locationId },
          { ghlLocationId: params.locationId }
        ]
      }
    });

    if (!location) {
      return { success: false, error: 'Location not found' };
    }

    resolvedLocationId = location.id;
    const access = await getActiveContactsAccess(location.id);
    if (!access || access.userId !== userId) return { success: false, error: 'Unauthorized' };
    recoveryAccess = access;

    const normalizedPhone = normalizePhone(params.phoneNumber);
    const normalizedEmail = (params.email || '').trim().toLowerCase() || null;

    if (normalizedPhone) {
      const exactMatch = (await findContactsByPhoneDigitsWithFallback(db, location.id, normalizedPhone, { take: 1 }))[0];

      if (exactMatch) {
        const allowed = await db.contact.findFirst({
          where: { id: exactMatch.id, ...buildContactManageWhere(access) }, select: { id: true },
        });
        if (!allowed) return { success: false, error: 'A matching contact exists but is assigned to another member.' };
        return {
          success: true,
          contactId: exactMatch.id,
          isNew: false,
          name: exactMatch.name || params.displayName,
        };
      }
    }

    // Check for existing contact by email
    if (normalizedEmail) {
      const emailMatch = await db.contact.findFirst({
        where: { locationId: location.id, email: normalizedEmail },
        select: { id: true, name: true },
      });

      if (emailMatch) {
        const allowed = await db.contact.findFirst({
          where: { id: emailMatch.id, ...buildContactManageWhere(access) }, select: { id: true },
        });
        if (!allowed) return { success: false, error: 'A matching contact exists but is assigned to another member.' };
        return {
          success: true,
          contactId: emailMatch.id,
          isNew: false,
          name: emailMatch.name || params.displayName,
        };
      }
    }

    // Parse display name into first/last
    const nameParts = params.displayName.trim().split(/\s+/);
    const firstName = nameParts[0] || params.displayName;
    const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : undefined;

    // Resolve internal user ID for history logging
    const dbUser = await db.user.findUnique({ where: { clerkId: userId }, select: { id: true } });

    const contact = await db.$transaction(async (tx) => {
      const created = await tx.contact.create({
        data: {
          locationId: location.id,
          name: params.displayName,
          firstName,
          lastName,
          phone: normalizedPhone,
          email: normalizedEmail,
          contactType: 'Lead',
          status: 'new',
          leadSource: 'WhatsApp Contact Share',
          leadStage: 'Unassigned',
          leadPriority: 'Medium',
          assignedUserId: access.internalUserId,
          leadAssignedToAgent: access.internalUserId,
        },
      });

      await logContactHistory(tx, created.id, dbUser?.id || null, 'CREATED', {
        source: 'whatsapp_contact_share',
        sharedName: params.displayName,
        sharedPhone: normalizedPhone,
        sharedEmail: normalizedEmail,
        sharedOrganization: params.organization,
      });

      await enqueueContactSync(tx as Prisma.TransactionClient, {
        contactId: created.id,
        locationId: params.locationId,
        operation: 'create',
        payload: { preferredUserId: access.internalUserId }
      });

      return created;
    });

    return {
      success: true,
      contactId: contact.id,
      isNew: true,
      name: contact.name || params.displayName,
    };
  } catch (error: any) {
    // Handle unique constraint violation (phone/email already exists from concurrent request)
    if (String(error?.code) === 'P2002') {
      const field = String(error?.meta?.target || '');
      const isPhone = field.includes('phone');
      const isEmail = field.includes('email');

      const existing = await db.contact.findFirst({
        where: {
          locationId: resolvedLocationId ?? params.locationId,
          ...(isPhone && params.phoneNumber ? { phone: normalizePhone(params.phoneNumber) } : {}),
          ...(isEmail && params.email ? { email: params.email.trim().toLowerCase() } : {}),
        },
        select: { id: true, name: true },
      });

      if (existing && recoveryAccess) {
        const allowed = await db.contact.findFirst({
          where: { id: existing.id, ...buildContactManageWhere(recoveryAccess) },
          select: { id: true },
        });
        if (!allowed) {
          return { success: false, error: 'A matching contact exists but is assigned to another member.' };
        }
        return {
          success: true,
          contactId: existing.id,
          isNew: false,
          name: existing.name || params.displayName,
        };
      }
    }

    console.error('[saveSharedContact] Error:', error);
    return { success: false, error: error?.message || 'Failed to save contact' };
  }
}

/**
 * Resolves the saved state of multiple contact phone numbers to hydrate message interfaces.
 */
export async function checkSharedContactsSavedState(
  locationId: string,
  phoneNumbers: string[]
) {
    await assertCrmActionAllowed("contacts/actions.ts", "checkSharedContactsSavedState");
  try {
    const { userId } = await auth();
    if (!userId) return { success: false, error: 'Unauthorized' };

    // Resolve internal location ID
    const location = await db.location.findFirst({
      where: {
        OR: [
          { id: locationId },
          { ghlLocationId: locationId }
        ]
      },
      select: { id: true }
    });

    if (!location) return { success: false, error: 'Location not found or unauthorized' };
    const access = await getActiveContactsAccess(location.id);
    if (!access || access.userId !== userId) return { success: false, error: 'Location not found or unauthorized' };

    const normalizedPhones = phoneNumbers.map(normalizePhone).filter(Boolean) as string[];
    if (normalizedPhones.length === 0) {
      return { success: true, states: {} };
    }

    const existingContacts = await findContactsByPhoneDigitsBatchWithFallback(db, location.id, normalizedPhones);
    const existingContactIds = Array.from(new Set(existingContacts.map((contact) => contact.id)));
    const existingContactsWithConversations = existingContactIds.length > 0
      ? await db.contact.findMany({
          where: {
            id: { in: existingContactIds },
            ...buildContactManageWhere(access),
          },
          select: {
            id: true,
            phone: true,
            conversations: {
              take: 1,
              orderBy: { createdAt: 'desc' },
              select: { id: true, ghlConversationId: true }
            }
          }
        })
      : [];

    const finalStates: Record<string, { saved: boolean; contactId: string; conversationId?: string }> = {};
    phoneNumbers.forEach(inputPhone => {
      const normalized = normalizePhone(inputPhone);
      if (!normalized) return;
      const inputDigits = normalized.replace(/\D/g, '');
      const matched = existingContactsWithConversations.find(c => phoneDigitsLikelyMatch(inputDigits, c.phone));
      if (matched) {
        finalStates[inputPhone] = { 
          saved: true, 
          contactId: matched.id,
          conversationId: matched.conversations?.[0]?.id
        };
      }
    });

    return { success: true, states: finalStates };
  } catch (error: any) {
    console.error('[checkSharedContactsSavedState] Error:', error);
    return { success: false, error: error?.message || 'Failed to check contacts' };
  }
}
