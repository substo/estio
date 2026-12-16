import assert from "node:assert/strict";
import test from "node:test";
import { ownerAndReferenceClauses } from "./owner-reference-filter";

test("no owner and no reference add no clause", () => {
    assert.deepEqual(ownerAndReferenceClauses({}), []);
    assert.deepEqual(ownerAndReferenceClauses({ ownerId: "  ", reference: "   " }), []);
    assert.deepEqual(ownerAndReferenceClauses({ ownerId: "all" }), []);
});

test("owner filters on the owner role of that contact, in any letter case", () => {
    assert.deepEqual(ownerAndReferenceClauses({ ownerId: " contact-1 " }), [
        { contactRoles: { some: { contactId: "contact-1", role: { equals: "owner", mode: "insensitive" } } } },
    ]);
});

test("reference is a partial, case-insensitive match", () => {
    assert.deepEqual(ownerAndReferenceClauses({ reference: " ab-12 " }), [
        { reference: { contains: "ab-12", mode: "insensitive" } },
    ]);
});

test("owner and reference combine", () => {
    assert.equal(ownerAndReferenceClauses({ ownerId: "c", reference: "r" }).length, 2);
});
