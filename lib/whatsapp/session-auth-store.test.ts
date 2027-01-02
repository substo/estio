import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { finishInitialLogin } from "../device-tunnel/initial-login";
import type { DeviceTunnelRuntimeOwnership } from "../device-tunnel/runtime-ownership";
import { WhatsAppSessionAuthCoordinator } from "./session-auth-coordinator";
import { SessionAuthPlacementStore } from "./session-auth-store";

const ownership: DeviceTunnelRuntimeOwnership = {
    locationId: "location-a", sessionId: "session-a", bindingId: "binding-a",
    gatewayNodeId: "node-a", assignmentEpoch: 5, ownerInstanceId: "release-a", leaseEpoch: 7,
};

function matches(value: any, where: any): boolean {
    return Object.entries(where || {}).every(([key, expected]: [string, any]) => {
        const actual = value[key];
        if (expected && typeof expected === "object" && "in" in expected) return expected.in.includes(actual);
        if (expected && typeof expected === "object" && "lt" in expected) return actual < expected.lt;
        if (expected && typeof expected === "object" && "not" in expected) return actual !== expected.not;
        return actual === expected;
    });
}

function fakeDb() {
    const state: any = {
        placement: {
            id: "placement-a", locationId: ownership.locationId, sessionId: ownership.sessionId,
            bindingId: ownership.bindingId, provider: "r2_encrypted_snapshot", state: "detached",
            gatewayNodeId: null, assignmentEpoch: 0, ownerInstanceId: null, leaseEpoch: 0,
            authEpoch: 2, operationId: null, operationStartedAt: null, operationDeadlineAt: null,
            currentGeneration: 2, lastKnownGoodGeneration: 2, recoveryStatus: "healthy", lastErrorCode: null,
        },
        generations: [
            { id: "g1", placementId: "placement-a", sessionId: ownership.sessionId, generation: 1, status: "retired", quarantinedAt: null, objectKey: "object-1", createdAt: new Date("2026-07-18") },
            { id: "g2", placementId: "placement-a", sessionId: ownership.sessionId, generation: 2, status: "verified", quarantinedAt: null, objectKey: "object-2", createdAt: new Date("2026-07-19") },
        ],
        audits: [] as any[],
    };
    const db: any = {
        $transaction: async (callback: any) => callback(db),
        deviceTunnelSessionLease: { findUnique: async () => ({
            sessionId: ownership.sessionId, bindingId: ownership.bindingId, gatewayNodeId: ownership.gatewayNodeId,
            ownerInstanceId: ownership.ownerInstanceId, epoch: ownership.leaseEpoch, state: "active",
            expiresAt: new Date(Date.now() + 60_000), session: { locationId: ownership.locationId },
            binding: { id: ownership.bindingId, locationId: ownership.locationId, sessionId: ownership.sessionId, gatewayNodeId: ownership.gatewayNodeId, assignmentEpoch: ownership.assignmentEpoch, desiredState: "active" },
            gatewayNode: { id: ownership.gatewayNodeId, status: "online" },
        }) },
        whatsAppSessionAuthPlacement: {
            upsert: async () => ({ ...state.placement }),
            findUnique: async () => ({ ...state.placement }),
            update: async ({ where, data }: any) => {
                if (!matches(state.placement, where)) throw new Error("placement not found");
                Object.assign(state.placement, data);
                return { ...state.placement };
            },
            updateMany: async ({ where, data }: any) => {
                if (!matches(state.placement, where)) return { count: 0 };
                Object.assign(state.placement, data);
                return { count: 1 };
            },
        },
        whatsAppSessionAuthGeneration: {
            create: async ({ data }: any) => {
                if (state.generations.some((item: any) => item.placementId === data.placementId && item.generation === data.generation)) {
                    throw new Error("Duplicate placement generation");
                }
                const value = { id: `g${data.generation}`, createdAt: new Date(), quarantinedAt: null, ...data };
                state.generations.push(value);
                return value;
            },
            findUnique: async ({ where }: any) => state.generations.find((item: any) =>
                item.placementId === where.placementId_generation.placementId
                && item.generation === where.placementId_generation.generation) || null,
            findFirst: async ({ where, orderBy }: any) => {
                assert.equal(orderBy.generation, "desc");
                return [...state.generations].filter((item) => matches(item, where))
                    .sort((a, b) => b.generation - a.generation)[0] || null;
            },
            findMany: async ({ where }: any) => state.generations.filter((item: any) => matches(item, where)),
            update: async ({ where, data }: any) => {
                const value = state.generations.find((item: any) => item.id === where.id);
                if (!value) throw new Error("generation not found");
                Object.assign(value, data);
                return value;
            },
            updateMany: async ({ where, data }: any) => {
                const values = state.generations.filter((item: any) => matches(item, where));
                values.forEach((item: any) => Object.assign(item, data));
                return { count: values.length };
            },
        },
        whatsAppSessionAuthAuditEvent: { create: async ({ data }: any) => { state.audits.push(data); return data; } },
    };
    return { db, state };
}

function checkpoint(placement: Awaited<ReturnType<SessionAuthPlacementStore["claimDetach"]>>) {
    const archive: any = { ciphertext: Buffer.from("cipher"), metadata: {
        encryptionAlgorithm: "AES-256-GCM", formatVersion: 1, kmsKeyName: "kms", encryptedDek: "dek",
        iv: "iv", authTag: "tag", ciphertextSha256: "c".repeat(64), plaintextSha256: "p".repeat(64),
        encryptedSize: 6, plaintextSize: 10,
    } };
    return {
        placement, ownership, generation: placement.nextGeneration, objectKey: `object-${placement.nextGeneration}`,
        objectVersionId: null, objectEtag: null, archive,
    };
}

test("relink checkpoints above deleted history and never recovers the previous login", async (t) => {
    const { db, state } = fakeDb();
    const store = new SessionAuthPlacementStore(db);
    state.generations.push(
        { placementId: state.placement.id, generation: 4, status: "deleted" },
        { placementId: "other-placement", generation: 20, status: "verified" },
    );
    await store.requireRelink(state.placement.id);
    const dataPath = await mkdtemp(path.join(os.tmpdir(), "wa-auth-relink-checkpoint-"));
    t.after(() => rm(dataPath, { recursive: true, force: true }));
    const objects = new Map<string, Buffer>();
    const reads: string[] = [];
    const coordinator = () => new WhatsAppSessionAuthCoordinator({
        store, dataPath, kmsKeyName: "test",
        keyWrapper: {
            generateDataKey: async () => ({ plaintextKey: Buffer.alloc(32, 1), encryptedKey: "test" }),
            decryptDataKey: async () => Buffer.alloc(32, 1),
        },
        objectStore: {
            async putImmutable({ key, ciphertext }) {
                objects.set(key, ciphertext);
                return { etag: null, versionId: null };
            },
            async get({ key }) {
                reads.push(key);
                return objects.get(key)!;
            },
        },
    });
    const session = { ownership, bridgeSessionId: "bridge_session_1" };
    const worker = coordinator();
    const { placement, profilePath } = await worker.attach(session);
    const marker = path.join(profilePath, "Default", "IndexedDB", "auth.db");
    await mkdir(path.dirname(marker), { recursive: true });
    await mkdir(path.join(profilePath, "Default", "Local Storage"), { recursive: true });
    await writeFile(marker, "new-login");
    const detached = await worker.checkpointAndDetach({ ...session, placement, quiesce: async () => {} });
    assert.equal(detached.currentGeneration, 5);
    const key = (await store.generation(placement.id, 5)).objectKey;
    assert.match(key, /\/generation\/5\//);
    assert.equal((await store.generation("other-placement", 20)).status, "verified");
    // A retention worker can mark a generation retired before object deletion finishes.
    assert.equal(await store.claimGenerationDeletion(placement.id, 2), true);
    await assert.rejects(worker.rollbackToPrevious(placement.id, ownership), /No older verified/);
    const restored = await coordinator().attach(session);
    assert.equal(await readFile(marker, "utf8"), "new-login");
    await store.detachWithoutCheckpoint(restored.placement.id, ownership);
    objects.set(key, Buffer.from("corrupt"));
    await assert.rejects(coordinator().attach(session), { code: "SESSION_AUTH_RELINK_REQUIRED" });
    assert.equal(state.placement.state, "relink_required");
    assert.equal(state.placement.currentGeneration, 0);
    assert.deepEqual(reads, [key, key, key]);
});

test("transactional store fences attach, publishes a monotonic checkpoint, and rolls back to retained auth", async () => {
    const { db, state } = fakeDb();
    const store = new SessionAuthPlacementStore(db);
    const claimed = await store.claimAttach(ownership);
    assert.equal(state.placement.state, "attaching");
    assert.equal(state.placement.authEpoch, 7);
    const attached = await store.completeAttach(claimed.placement, ownership);
    const detaching = await store.claimDetach(attached, ownership);
    await store.publishCheckpoint(checkpoint(detaching));
    assert.equal(state.placement.currentGeneration, 3);
    assert.equal(state.generations.find((item: any) => item.generation === 2).status, "retired");
    const rolledBack = await store.rollbackToPrevious(state.placement.id, ownership);
    assert.equal(rolledBack.currentGeneration, 2);
    assert.equal(rolledBack.authEpoch, 8);
    assert.equal(state.generations.find((item: any) => item.generation === 2).status, "verified");
    assert.deepEqual(state.audits.map((item: any) => item.eventType), [
        "attach_claimed", "attach_completed", "detach_claimed", "checkpoint_published", "operator_rollback",
    ]);
    const retry = await store.completeAttach((await store.claimAttach(ownership)).placement, ownership);
    const next = await store.claimDetach(retry, ownership);
    assert.equal(next.nextGeneration, 4);
    await store.publishCheckpoint(checkpoint(next));
    const restoring = await store.claimAttach(ownership);
    const recovery = await store.quarantineAndSelectPrevious(restoring.placement, 4, "integrity_failed");
    assert.equal(recovery.previousGeneration, 3);
});

test("only one detach can claim a generation and clear fences its upload even under the same lease", async () => {
    const { db, state } = fakeDb();
    const store = new SessionAuthPlacementStore(db);
    const attached = await store.completeAttach((await store.claimAttach(ownership)).placement, ownership);
    const results = await Promise.allSettled([store.claimDetach(attached, ownership), store.claimDetach(attached, ownership)]);
    const winners = results.filter(result => result.status === "fulfilled");
    assert.equal(winners.length, 1);
    const stale = checkpoint(winners[0].value);
    await store.requireRelink(attached.id);
    const relinked = await store.completeAttach((await store.claimAttach(ownership)).placement, ownership);
    await assert.rejects(store.claimDetach(attached, ownership), /fenced/);
    const fresh = checkpoint(await store.claimDetach(relinked, ownership));
    assert.equal(fresh.generation, stale.generation);
    await assert.rejects(store.publishCheckpoint(stale), /fenced/);
    await store.failOperation(stale.placement, "checkpoint_failed");
    await store.publishCheckpoint(fresh);
    assert.equal(state.generations.length, 3);
    assert.equal(state.generations[2].authEpoch, relinked.authEpoch);
});

test("publication rechecks the generation and lease after the upload", async () => {
    const { db, state } = fakeDb();
    const store = new SessionAuthPlacementStore(db);
    const attached = await store.completeAttach((await store.claimAttach(ownership)).placement, ownership);
    const upload = checkpoint(await store.claimDetach(attached, ownership));
    state.generations.push({ placementId: attached.id, generation: 5, status: "deleted" });
    await assert.rejects(store.publishCheckpoint(upload), /generation was fenced/);
    db.deviceTunnelSessionLease.findUnique = async () => null;
    await assert.rejects(store.publishCheckpoint(upload), /not authoritative/);
    assert.equal(state.placement.currentGeneration, 2);
    assert.equal((await store.generation(attached.id, 2)).status, "verified");
    assert.equal(await store.generation(attached.id, 3), null);
});

test("authoritative unhealthy owner detaches without publishing a checkpoint", async () => {
    const { db, state } = fakeDb();
    const store = new SessionAuthPlacementStore(db);
    const claimed = await store.claimAttach(ownership);
    const attached = await store.completeAttach(claimed.placement, ownership);

    const detached = await store.detachWithoutCheckpoint(attached.id, ownership);

    assert.equal(detached.state, "detached");
    assert.equal(detached.currentGeneration, 2);
    assert.equal(detached.lastKnownGoodGeneration, 2);
    assert.equal(detached.authEpoch, 8);
    assert.equal(detached.gatewayNodeId, null);
    assert.equal(detached.ownerInstanceId, null);
    assert.equal(detached.leaseEpoch, 0);
    assert.equal(detached.lastErrorCode, "unhealthy_profile_discarded");
    assert.deepEqual(state.audits.map((item: any) => item.eventType), [
        "attach_claimed", "attach_completed", "checkpoint_skipped",
    ]);
});

test("relink-required placement forces the worker to discard any stale local login", async () => {
    const { db, state } = fakeDb();
    const store = new SessionAuthPlacementStore(db);
    const old = await store.completeAttach((await store.claimAttach(ownership)).placement, ownership);
    // Older unlink operations left both the generation and auth epoch unchanged.
    Object.assign(state.placement, {
        state: "relink_required",
        gatewayNodeId: null,
        ownerInstanceId: null,
        leaseEpoch: 0,
        currentGeneration: 2,
        lastKnownGoodGeneration: 2,
        recoveryStatus: "relink_required",
        lastErrorCode: "operator_clear",
    });
    await store.failOperation(old, "late_failure");
    const claimed = await store.claimAttach(ownership);

    assert.equal(claimed.discardLocalProfile, true);
    assert.equal(claimed.placement.currentGeneration, 0);
    assert.equal(claimed.placement.lastKnownGoodGeneration, 0);
    assert.equal(claimed.placement.state, "attaching");
    await assert.rejects(store.quarantineAndSelectPrevious(claimed.placement, 2, "stale"), /fenced/);
    assert.equal(state.placement.currentGeneration, 0);
});

test("first checkpoint starts at one when the placement has no history", async () => {
    const { db, state } = fakeDb();
    Object.assign(state.placement, { currentGeneration: 0, lastKnownGoodGeneration: 0 });
    state.generations = [];
    const store = new SessionAuthPlacementStore(db);
    const attached = await store.completeAttach((await store.claimAttach(ownership)).placement, ownership);
    const first = await store.claimDetach(attached, ownership);
    assert.equal(first.nextGeneration, 1);
    assert.equal((await store.publishCheckpoint(checkpoint(first))).currentGeneration, 1);
});

test("non-authoritative owner cannot detach a durable profile without a checkpoint", async () => {
    const { db } = fakeDb();
    const store = new SessionAuthPlacementStore(db);
    const claimed = await store.claimAttach(ownership);
    const attached = await store.completeAttach(claimed.placement, ownership);

    await assert.rejects(
        store.detachWithoutCheckpoint(attached.id, { ...ownership, ownerInstanceId: "stale-owner" }),
        /not authoritative/,
    );
});

test("authoritative owner fences and retries its own expired attach operation", async () => {
    const { db, state } = fakeDb();
    Object.assign(state.placement, {
        state: "attaching",
        gatewayNodeId: ownership.gatewayNodeId,
        assignmentEpoch: ownership.assignmentEpoch,
        ownerInstanceId: ownership.ownerInstanceId,
        leaseEpoch: ownership.leaseEpoch,
        authEpoch: 8,
        operationId: "expired-attach",
        operationStartedAt: new Date(Date.now() - 180_000),
        operationDeadlineAt: new Date(Date.now() - 60_000),
    });
    const store = new SessionAuthPlacementStore(db);

    const claimed = await store.claimAttach(ownership);

    assert.equal(claimed.placement.state, "attaching");
    assert.equal(claimed.placement.authEpoch, 10);
    assert.notEqual(claimed.placement.operationId, "expired-attach");
    assert.deepEqual(state.audits.map((item: any) => ({
        eventType: item.eventType,
        errorCode: item.errorCode,
    })), [
        {
            eventType: "expired_owner_operation_fenced",
            errorCode: "expired_owner_operation_fenced",
        },
        { eventType: "attach_claimed", errorCode: null },
    ]);
});

test("authoritative owner cannot replace its own unexpired attach operation", async () => {
    const { db, state } = fakeDb();
    Object.assign(state.placement, {
        state: "attaching",
        gatewayNodeId: ownership.gatewayNodeId,
        assignmentEpoch: ownership.assignmentEpoch,
        ownerInstanceId: ownership.ownerInstanceId,
        leaseEpoch: ownership.leaseEpoch,
        authEpoch: 8,
        operationId: "live-attach",
        operationStartedAt: new Date(),
        operationDeadlineAt: new Date(Date.now() + 60_000),
    });
    const store = new SessionAuthPlacementStore(db);

    await assert.rejects(
        store.claimAttach(ownership),
        /still owned by an authoritative runtime lease/,
    );
    assert.equal(state.placement.operationId, "live-attach");
    assert.equal(state.audits.length, 0);
});

test("an iPhone disconnect during the first save lets it commit before voluntary lease release", async () => {
    const { db, state } = fakeDb();
    Object.assign(state.placement, { currentGeneration: 0, lastKnownGoodGeneration: 0 });
    state.generations = [];
    const store = new SessionAuthPlacementStore(db);
    const attached = await store.completeAttach((await store.claimAttach(ownership)).placement, ownership);
    const saving = await store.claimDetach(attached, ownership);
    let elapsed = 0;
    db.whatsAppSessionAuthPlacement.findFirst = async ({ where }: any) => {
        const { binding, operationDeadlineAt, ...filter } = where;
        assert.deepEqual(binding.is, { desiredState: "active", status: "offline", assignmentEpoch: ownership.assignmentEpoch });
        assert.ok(operationDeadlineAt.gt instanceof Date);
        return matches(state.placement, filter) ? { operationId: state.placement.operationId } : null;
    };
    const pause = async (ms: number) => {
        elapsed += ms;
        // The observed disconnect came two seconds after the save started.
        if (elapsed === 6000) await store.publishCheckpoint(checkpoint(saving));
    };
    await finishInitialLogin(db, { ...ownership, leaseEpoch: 99 }, 20000, pause, () => elapsed);
    assert.equal(elapsed, 0);
    await finishInitialLogin(db, ownership, 20000, pause, () => elapsed);
    assert.equal(elapsed, 6000);
    assert.equal(state.placement.currentGeneration, 1);
    assert.equal(state.placement.state, "detached");
    assert.equal(state.generations.length, 1);
    assert.equal((await store.claimAttach(ownership)).placement.currentGeneration, 1);
});

test("a stuck first save cannot extend the existing authorization or survive an owner change", async () => {
    const { db, state } = fakeDb();
    Object.assign(state.placement, { currentGeneration: 0, lastKnownGoodGeneration: 0 });
    state.generations = [];
    const store = new SessionAuthPlacementStore(db);
    const attached = await store.completeAttach((await store.claimAttach(ownership)).placement, ownership);
    const saving = await store.claimDetach(attached, ownership);
    db.whatsAppSessionAuthPlacement.findFirst = async () => ({ operationId: saving.operationId });
    for (const limit of [0, 575, 30000]) {
        let elapsed = 0;
        await finishInitialLogin(db, ownership, limit, async ms => { elapsed += ms; }, () => elapsed);
        assert.equal(elapsed, Math.min(15000, limit));
    }
    db.deviceTunnelSessionLease.findUnique = async () => null;
    await assert.rejects(store.publishCheckpoint(checkpoint(saving)), /not authoritative/);
    assert.equal(state.generations.length, 0);
});
