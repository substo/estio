import "server-only";
import { createHash, createHmac, KeyObject } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { auth } from "@clerk/nextjs/server";
import type { Prisma } from "@prisma/client";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import { ACTIVE_LOCATION_COOKIE } from "../auth/active-location";
import {
  launchHeader, reportHeader, reservedReviewHeaders, reviewEnabled, sameReviewHeaders, validReviewDocumentCookies, validReviewRequestCookies,
} from "../auth/dearbuild-review-http";
import { reviewNavigation } from "../auth/review-navigation";
import { BuildForbidden } from "./project-access";
import { publication } from "./release-publication";
import { samePublication, type ReadServingPublication } from "./review-document-evidence";
import type { LibraryReviewPage } from "./review-host-gate";

const origin = "https://estio.co";
const admission = z.object({
  method: z.literal("POST"), origin: z.literal(origin), routeTemplate: z.literal("/studio/library"),
  view: z.literal("saved-sources"), open: z.literal(true), generation: z.string().regex(/^[a-f0-9]{32}$/),
  serving: publication,
}).strict();
const fetchSample = admission.extend({
  originalTarget: z.literal("/api/build/review"), action: z.enum(["begin", "cancel", "collect", "exchange"]),
});
const renderSample = admission.extend({
  originalTarget: z.literal("/studio/library"), action: z.literal("render"), initialDocument: z.literal(true),
  form: z.string().regex(/^reserved=[0-9a-f]{64}\r\n$/), rendered: publication,
});
type Scope = Parameters<ReadServingPublication>[0];
type Sample = z.infer<typeof fetchSample> | z.infer<typeof renderSample>;
type Action = Exclude<Sample["action"], "render" | "exchange">;

// Trusted request-local adapter only. With tx, the reader must hold the
// deployment admission lock on that transaction through commit. No default.
export type ReadLaunchAdmission = (scope: Scope, tx?: Prisma.TransactionClient) => Promise<Sample | null>;
export type LaunchDependencies = Readonly<{ read: ReadLaunchAdmission; key: KeyObject }>;

function requireLaunch(value: unknown): asserts value {
  if (!value) throw new BuildForbidden();
}

export async function launchAdmission(scope: Scope, action: Sample["action"], read: ReadLaunchAdmission) {
  async function sample(tx?: Prisma.TransactionClient) {
    const raw = await read(scope, tx);
    const value = action === "render" ? renderSample.parse(raw) : fetchSample.parse(raw);
    requireLaunch(reviewEnabled() && value.action === action &&
      (value.action !== "render" || samePublication(value.rendered, value.serving)));
    return value;
  }
  const initial = await sample();
  return {
    opening: initial.serving, generation: initial.generation,
    commitment: initial.action === "render" ? initial.form.slice(9, -2) : undefined,
    async recheck(tx?: Prisma.TransactionClient) {
      requireLaunch(isDeepStrictEqual(initial, await sample(tx)));
    },
  };
}

// A dedicated server key lets another process reconstruct the same reference
// without a recoverable credential in either table or any process-local map.
export function launchMac(key: KeyObject, purpose: "scope" | "reference", ...fields: string[]) {
  requireLaunch(key instanceof KeyObject && key.type === "secret" && key.symmetricKeySize === 32);
  return createHmac("sha256", key).update(JSON.stringify(["library-v1", purpose, ...fields])).digest("hex");
}

const canonical = ["host", "origin", "referer", "content-type", "content-length", "sec-fetch-mode", "sec-fetch-site",
  "sec-fetch-dest", "sec-fetch-user", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "x-forwarded-for"];
const controls = /^(?:x?middleware|nextrouter|nextaction|nexturl|rsc|xnextjs|xoriginal|xrewrite|xhttpmethod|xmethodoverride|xactionforwarded|proxyauthorization|forwarded|purpose|secpurpose|xpurpose|xmoz|contentencoding|transferencoding|xestioinitialdocument)/;
const claims = /^x?(?:estio)?(?:review)?(?:seed|commitment|generation|publication|renderid|reserved|proof|credential|reference|user|reviewer|revision|slot|fingerprint|buildid)$/;
function rejectControls(h: Headers) {
  for (const name of h.keys()) {
    const key = name.replace(/[^a-z0-9]/g, "");
    requireLaunch(!controls.test(key) && !claims.test(key) && !key.includes("prefetch") &&
      (!key.startsWith("xforwarded") || canonical.includes(name)) &&
      !canonical.some(field => key === field.replaceAll("-", "") && name !== field));
  }
  requireLaunch(!h.get("accept")?.toLowerCase().includes("text/x-component"));
}

// Keep Note separate from launch actions. Both samples must come from trusted
// request-local sources. Never reconstruct the capture from the submitted bytes.
const noteAdmission = admission.extend({
  originalTarget: z.literal("/api/build/review"), action: z.literal("note"),
});
const noteCapture = admission.pick({ origin: true, routeTemplate: true, view: true, generation: true }).extend({
  captured: publication, sessionBinding: z.string().regex(/^[a-f0-9]{64}$/),
  requestFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
});
export type ReservedNoteEvidence = Readonly<{
  // With tx, lock the deployment admission row FOR SHARE through commit.
  readAdmission: (scope: Scope, tx?: Prisma.TransactionClient) => Promise<z.infer<typeof noteAdmission> | null>;
  readCapture: (request: Request, scope: Scope) => Promise<z.infer<typeof noteCapture> | null>;
}>;

export type ReportedNoteEvidence = Readonly<{
  readAdmission: ReservedNoteEvidence["readAdmission"];
  // Snapshot before normalization. The original request association is mandatory.
  readOriginal: () => { request: Request; rawHeaders: readonly string[] } | null;
}>;

export function originalReport(request: Request, read: ReportedNoteEvidence["readOriginal"]) {
  const input = read();
  requireLaunch(input?.request === request && Array.isArray(input.rawHeaders) && input.rawHeaders.length % 2 === 0);
  const original = new Headers();
  for (let i = 0; i < input.rawHeaders.length; i += 2) {
    const name = input.rawHeaders[i], value = input.rawHeaders[i + 1];
    requireLaunch(typeof name === "string" && typeof value === "string" && !original.has(name));
    original.set(name, value);
    requireLaunch(original.get(name) === value && request.headers.get(name) === value);
  }
  requireLaunch(reservedReviewHeaders(original) && sameReviewHeaders(request.headers, original, true));
  for (const name of [...canonical, "x-studio-tenant"]) {
    requireLaunch(original.get(name) === request.headers.get(name));
  }
  const report = original.get(reportHeader);
  requireLaunch(report);
  return report;
}

// Consistency only. The reviewer can choose both the bytes and the digest.
// No live capture is inferred. Admission still comes from the serving process.
export async function bindReportedNote(request: Request, scope: Scope, bytes: Uint8Array, report: string,
  { readAdmission, readOriginal }: ReportedNoteEvidence) {
  const prefix = "library-save-v1:";
  const launch = request.headers.get(launchHeader);
  const digest = createHash("sha256").update(prefix + launch + ":").update(bytes).digest("hex");
  requireLaunch(report === prefix + digest);
  async function sample(tx?: Prisma.TransactionClient) {
    const active = noteAdmission.parse(await readAdmission(scope, tx));
    requireLaunch(reviewEnabled() && !request.signal.aborted && originalReport(request, readOriginal) === report);
    return active;
  }
  const initial = await sample();
  return {
    release: initial.serving, generation: initial.generation,
    async recheck(tx?: Prisma.TransactionClient) {
      requireLaunch(isDeepStrictEqual(initial, await sample(tx)));
    },
  };
}

export async function reservedNoteHeaders(request: Request) {
  const ambient = await headers();
  for (const h of [request.headers, ambient]) {
    rejectControls(h);
    requireLaunch(!h.has("sec-fetch-user"));
    for (const name of h.keys()) {
      requireLaunch(!/^x?(?:estio)?(?:review)?(?:sessionbinding|requestfingerprint|capture|captured|serving|openingdigest|selectionsource|provenance|report)$/
        .test(name.replace(/[^a-z0-9]/g, "")));
    }
  }
  for (const name of ["content-type", "content-length"]) requireLaunch(request.headers.get(name) === ambient.get(name));
}

export async function bindReservedNote(request: Request, scope: Scope, bytes: Uint8Array, sessionBinding: string,
  { readAdmission, readCapture }: ReservedNoteEvidence) {
  const fingerprint = createHash("sha256").update(bytes).digest("hex");
  async function sample(tx?: Prisma.TransactionClient) {
    const active = noteAdmission.parse(await readAdmission(scope, tx));
    const capture = noteCapture.parse(await readCapture(request, scope));
    // Outside the transaction no admission lock spans the capture read.
    if (!tx) requireLaunch(isDeepStrictEqual(active, noteAdmission.parse(await readAdmission(scope))));
    requireLaunch(reviewEnabled() && !request.signal.aborted && capture.sessionBinding === sessionBinding &&
      capture.requestFingerprint === fingerprint && capture.generation === active.generation &&
      samePublication(capture.captured, active.serving));
    return active;
  }
  const initial = await sample();
  return {
    release: initial.serving, generation: initial.generation,
    async recheck(tx?: Prisma.TransactionClient) {
      requireLaunch(isDeepStrictEqual(initial, await sample(tx)));
    },
  };
}

export async function launchRequest(request: Request, action: Action) {
  const h = request.headers, ambient = await headers();
  const tenant = h.get("x-studio-tenant");
  const session = await auth();
  requireLaunch(reviewEnabled() && !request.signal.aborted && session.sessionStatus === "active" && session.actor == null &&
    sameReviewHeaders(h, ambient) && sameReviewHeaders(ambient, h) && h.get("x-dearbuild-review-action") === action &&
    !h.has("x-dearbuild-review-proof") && !h.has("x-dearbuild-review-launch") && !h.has("x-dearbuild-review-document") &&
    h.get("sec-fetch-site") === "same-origin" && h.get("sec-fetch-mode") === "same-origin" &&
    h.get("sec-fetch-dest") === "empty" && !h.has("sec-fetch-user") &&
    h.get("referer") === origin + (action === "collect" ? "/studio/library" : "/dearbuild") &&
    tenant && /^[A-Za-z0-9_-]{1,255}$/.test(tenant) && validReviewRequestCookies(h.get("cookie") ?? "", tenant) &&
    h.get("content-type") === "text/plain;charset=UTF-8" && h.get("content-length") === (action === "collect" ? "97" : "75"));
  for (const name of ["content-type", "content-length", "sec-fetch-user"]) requireLaunch(h.get(name) === ambient.get(name));
  rejectControls(h);
  rejectControls(ambient);
}

// Do not decode a BOM, replacement characters, JSON or another form purpose.
export async function launchBody(request: Request, action: Action) {
  const bytes = Buffer.alloc(action === "collect" ? 97 : 75);
  const reader = request.body?.getReader();
  requireLaunch(reader);
  let offset = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    if (!(part.value instanceof Uint8Array) || offset + part.value.byteLength > bytes.length) {
      void reader.cancel().catch(() => {});
      throw new BuildForbidden();
    }
    bytes.set(part.value, offset);
    offset += part.value.byteLength;
  }
  requireLaunch(offset === bytes.length);
  const body = bytes.toString("latin1");
  if (action !== "collect") {
    requireLaunch(/^library-v1:[0-9a-f]{64}$/.test(body));
    return { commitment: body.slice(11) };
  }
  requireLaunch(/^[0-9a-f]{32}:[0-9a-f]{64}$/.test(body));
  return { renderId: body.slice(0, 32),
    commitment: createHash("sha256").update("library-v1:" + body.slice(33)).digest("hex") };
}

// Reuse the common document exclusions. This independent POST path requires
// the exact opener. It never supplies or changes a Fetch Metadata field.
export async function reservedHost(page: LibraryReviewPage) {
  const h = await headers();
  rejectControls(h);
  const query = page.searchParams;
  requireLaunch(reviewEnabled() && page.path === "/studio/library" && page.view === "sources" && query &&
    [Object.prototype, null].includes(Object.getPrototypeOf(query)) && !Reflect.ownKeys(query).length &&
    page.access.app === "estio" && page.access.locationId === page.locationId &&
    (page.access.role === "ADMIN" || page.access.role === "MEMBER") &&
    reviewNavigation("/dearbuild", h) && h.get("origin") === origin && h.get("referer") === origin + "/dearbuild" &&
    h.get("sec-fetch-site") === "same-origin" && (!h.has("sec-fetch-user") || h.get("sec-fetch-user") === "?1") &&
    h.get("content-type") === "text/plain" && h.get("content-length") === "75");
  const selected = (await cookies()).getAll(ACTIVE_LOCATION_COOKIE);
  requireLaunch(selected.length === 1 && selected[0].value === page.locationId &&
    /^[A-Za-z0-9_-]{1,255}$/.test(page.locationId) && validReviewDocumentCookies(h.get("cookie") ?? "", page.locationId));
  const { isAuthenticated, sessionStatus, tokenType, actor, userId, sessionId } = await auth();
  requireLaunch(isAuthenticated && sessionStatus === "active" && tokenType === "session_token" && actor == null &&
    userId?.trim() && userId === page.access.userId && sessionId?.trim());
  return { account: userId, session: sessionId, location: page.locationId, role: page.access.role };
}
