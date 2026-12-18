/**
 * Studio Trends phase 5: request handlers for the device consent routes. No Next.js imports, so tests inject fakes.
 * Same guards as the other Trends routes: Origin check, 8 KiB bound, strict zod, no-store.
 *
 *   GET  /api/studio/trends/devices?scope=mine|location     summary for the active Location (session)
 *   POST /api/studio/trends/devices                          one command (session)
 *   POST /api/studio/device/trends-lease                     the Mac's own renew or stop (device token, no session)
 *   POST /api/studio/device/trends-share                     the Mac's Send to Trends: one URL (device token, no session)
 */
import { guardMutation, readBoundedJson, respond } from "../route-guard";
import { deviceCommandSchema, deviceFailure, deviceLeaseSchema, deviceShareSchema, readScope, type DeviceFailure } from "./policy";
import type { TrendsShareService } from "./share";
import type { DeviceService } from "./service";
import type { DeviceStore } from "./store";

const respondFailure = (error: DeviceFailure) => respond({ error: error.message, reason: error.code, ...(error.detail ? { detail: error.detail } : {}) }, error.status);
const BAD_REQUEST = () => respond({ error: deviceFailure("invalid_request").message, reason: "invalid_request" }, 400);

export function createDeviceRouteHandlers(service: Pick<DeviceService, "summary" | "command">) {
  const run = async (work: () => Promise<Response>): Promise<Response> => {
    try { return await work(); } catch { return respondFailure(deviceFailure("unavailable")); }
  };
  return {
    summary: (request: Request, locationId: string) => run(async () => {
      const scope = readScope(new URL(request.url).searchParams.get("scope"));
      const result = await service.summary(locationId, scope);
      return result.ok ? respond(result.data) : respondFailure(result.error);
    }),
    command: (request: Request, locationId: string) => run(async () => {
      const blocked = guardMutation(request);
      if (blocked) return blocked;
      const body = await readBoundedJson(request);
      if (!body.ok) return body.response;
      const command = deviceCommandSchema.safeParse(body.value);
      if (!command.success) return BAD_REQUEST();
      const result = await service.command(locationId, command.data);
      return result.ok ? respond(result.data) : respondFailure(result.error);
    }),
  };
}

export interface DeviceAuthority {
  /** Resolves the device token to its app and Location, re-checks the approving account where the app requires it, or returns null. */
  authenticate(request: Request): Promise<{ app: "estio" | "substo"; locationId: string; tokenHash: string } | null>;
}

/** The paired Mac renews and stops its own leases. The token proves the device; the SQL reads the owner and grant from the lease. */
export function createDeviceLeaseRouteHandlers(deps: { store: Pick<DeviceStore, "deviceRenew" | "deviceStop">; authority: DeviceAuthority }) {
  return {
    async lease(request: Request): Promise<Response> {
      try {
        const read = await readBoundedJson(request);
        if (!read.ok) return read.response;
        const command = deviceLeaseSchema.safeParse(read.value);
        if (!command.success) return BAD_REQUEST();
        const device = await deps.authority.authenticate(request);
        if (!device) return respond({ error: "Device authentication required.", reason: "unauthorized" }, 401);
        const result = command.data.action === "renew"
          ? await deps.store.deviceRenew({ tokenHash: device.tokenHash, app: device.app, locationId: device.locationId, leaseId: command.data.leaseId, bytes: command.data.bytes, requests: command.data.requests })
          : await deps.store.deviceStop({ tokenHash: device.tokenHash, app: device.app, leaseId: command.data.leaseId });
        return result.ok ? respond(result.data) : respondFailure(result.error);
      } catch { return respondFailure(deviceFailure("unavailable")); }
    },
  };
}

/**
 * The paired Mac sends one URL to the inbox. The body holds a URL and a request key only; a Location, app or account in it is ignored.
 * The device token is checked first, so an unauthenticated caller learns nothing about the body rules.
 */
export function createDeviceShareRouteHandlers(deps: { service: Pick<TrendsShareService, "share">; authority: DeviceAuthority }) {
  return {
    async share(request: Request): Promise<Response> {
      try {
        const device = await deps.authority.authenticate(request);
        if (!device) return respond({ error: "Device authentication required.", reason: "unauthorized" }, 401);
        const read = await readBoundedJson(request);
        if (!read.ok) return read.response;
        const command = deviceShareSchema.safeParse(read.value);
        if (!command.success) return BAD_REQUEST();
        const result = await deps.service.share(device, command.data);
        return result.ok ? respond(result.data) : respondFailure(result.error);
      } catch { return respondFailure(deviceFailure("unavailable")); }
    },
  };
}
