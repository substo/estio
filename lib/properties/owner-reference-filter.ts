/**
 * Where-clauses for the Owner and Ref. No. filters. Pure, so a test can check them.
 * Owner: the property has an owner role (any letter case) for that contact.
 * Reference: partial, case-insensitive match. Blank or spaces-only input adds no clause.
 */
export function ownerAndReferenceClauses(params: { ownerId?: string; reference?: string }): Record<string, unknown>[] {
    const clauses: Record<string, unknown>[] = [];
    const ownerId = params.ownerId?.trim();
    if (ownerId && ownerId !== 'all') {
        clauses.push({ contactRoles: { some: { contactId: ownerId, role: { equals: 'owner', mode: 'insensitive' } } } });
    }
    const reference = params.reference?.trim();
    if (reference) clauses.push({ reference: { contains: reference, mode: 'insensitive' } });
    return clauses;
}
