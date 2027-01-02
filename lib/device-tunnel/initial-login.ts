import type { PrismaClient } from "@prisma/client";
import type { DeviceTunnelRuntimeOwnership } from "./runtime-ownership";

// The gateway has already closed every socket, fenced the browser and stopped
// renewals. Do not expire the lease under the first, already-running profile save.
// No new work, lease renewal, assignment change or additional login is allowed.
export async function finishInitialLogin(
    db: Pick<PrismaClient, "whatsAppSessionAuthPlacement">,
    ownership: DeviceTunnelRuntimeOwnership,
    expiresAt: number,
    sleep: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
    now = Date.now,
) {
    const until = Math.min(now() + 15_000, expiresAt);
    let operationId: string | undefined;
    while (now() < until) {
        const saving = await db.whatsAppSessionAuthPlacement.findFirst({
            where: {
                ...ownership, state: "detaching", currentGeneration: 0,
                operationId: operationId ?? { not: null }, operationDeadlineAt: { gt: new Date(now()) },
                binding: { is: { desiredState: "active", status: "offline", assignmentEpoch: ownership.assignmentEpoch } },
            },
            select: { operationId: true },
        });
        if (!saving?.operationId || (operationId && operationId !== saving.operationId)) return;
        operationId = saving.operationId;
        const remaining = until - now();
        if (remaining > 0) await sleep(Math.min(500, remaining));
    }
}
