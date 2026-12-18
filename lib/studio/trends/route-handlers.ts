/**
 * Studio Trends phase 2: request handlers for the API routes. No Next.js imports, so tests inject a fake inbox.
 * The routes resolve the tenant (`studioRouteParams`) and pass the Location id in. Every response is `no-store`.
 */
import { z } from "zod";
import { clampInboxLimit, failure, isUuid, parseInboxFilters, type TrendsFailure } from "./inbox-policy";
import type { TrendsInbox } from "./inbox-service";
import { guardMutation, readBoundedJson, respond, respondFailure, unavailable } from "./route-guard";

const text = (max: number) => z.string().max(max).nullish();
const intakeSchema = z.object({
  url: z.string().min(1).max(2048),
  origin: z.enum(["paste", "share"]),
  topic: text(80), language: text(10), market: text(80),
  idempotencyKey: z.string().uuid(),
  destinationLocationId: z.string().min(1).max(255),
}).strict();
const decisionSchema = z.object({
  action: z.enum(["shortlist", "dismiss", "restore"]),
  expectedVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  reason: z.enum(["off_topic", "already_seen", "low_quality", "other"]).nullish(),
}).strict();
const importSchema = z.object({ expectedVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER) }).strict();
const seenSchema = z.object({ ids: z.array(z.string().uuid()).max(100) }).strict();
const settingsSchema = z.object({ enabled: z.boolean(), expectedVersion: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }).strict();

const BAD_REQUEST = failure(400, "invalid_request", "Check the request details and try again.");
const NOT_FOUND = failure(404, "not_found", "This link is not in the Trends inbox.");

export function createTrendsRouteHandlers(inbox: Pick<TrendsInbox, "listContenders" | "getContender" | "submitContender" | "decideContender" | "importContenderLink" | "markContendersSeen" | "setTrendsEnabled">) {
  /** Run one handler. An unexpected error is a plain 503 and never leaks database text. */
  const run = async (work: () => Promise<Response>): Promise<Response> => {
    try { return await work(); } catch { return unavailable(); }
  };
  const failed = (error: TrendsFailure) => respondFailure(error);

  /** Guard, bound and validate a mutation body. */
  async function body<S extends z.ZodTypeAny>(request: Request, schema: S): Promise<{ ok: true; data: z.infer<S> } | { ok: false; response: Response }> {
    const blocked = guardMutation(request);
    if (blocked) return { ok: false, response: blocked };
    const read = await readBoundedJson(request);
    if (!read.ok) return read;
    const parsed = schema.safeParse(read.value);
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, response: failed(BAD_REQUEST) };
  }

  return {
    list: (request: Request, locationId: string) => run(async () => {
      const params = new URL(request.url).searchParams;
      const result = await inbox.listContenders(locationId, parseInboxFilters(params), params.get("cursor"), clampInboxLimit(params.get("limit")));
      return result.ok ? respond({ items: result.items, nextCursor: result.nextCursor, facets: result.facets }) : failed(result.error);
    }),

    intake: (request: Request, locationId: string) => run(async () => {
      const parsed = await body(request, intakeSchema);
      if (!parsed.ok) return parsed.response;
      const result = await inbox.submitContender(locationId, parsed.data);
      if (!result.ok) return failed(result.error);
      const { ok: _ok, ...data } = result;
      return respond(data, result.created ? 201 : 200);
    }),

    detail: (_request: Request, locationId: string, contenderId: string) => run(async () => {
      if (!isUuid(contenderId)) return failed(NOT_FOUND);
      const result = await inbox.getContender(locationId, contenderId);
      return result.ok ? respond({ contender: result.contender }) : failed(result.error);
    }),

    decide: (request: Request, locationId: string, contenderId: string) => run(async () => {
      const parsed = await body(request, decisionSchema);
      if (!parsed.ok) return parsed.response;
      if (!isUuid(contenderId)) return failed(NOT_FOUND);
      const result = await inbox.decideContender(locationId, contenderId, parsed.data);
      if (!result.ok) return failed(result.error);
      const { ok: _ok, ...data } = result;
      return respond(data);
    }),

    importLink: (request: Request, locationId: string, contenderId: string) => run(async () => {
      const parsed = await body(request, importSchema);
      if (!parsed.ok) return parsed.response;
      if (!isUuid(contenderId)) return failed(NOT_FOUND);
      const result = await inbox.importContenderLink(locationId, contenderId, parsed.data);
      if (!result.ok) return failed(result.error);
      const { ok: _ok, ...data } = result;
      return respond(data);
    }),

    seen: (request: Request, locationId: string) => run(async () => {
      const parsed = await body(request, seenSchema);
      if (!parsed.ok) return parsed.response;
      const result = await inbox.markContendersSeen(locationId, parsed.data.ids);
      return result.ok ? respond({ marked: result.marked }) : failed(result.error);
    }),

    settings: (request: Request, locationId: string) => run(async () => {
      const parsed = await body(request, settingsSchema);
      if (!parsed.ok) return parsed.response;
      const result = await inbox.setTrendsEnabled(locationId, parsed.data);
      return result.ok ? respond({ enabled: result.enabled, version: result.version }) : failed(result.error);
    }),
  };
}
