import "server-only";
import { createSecretKey } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { associationAuthority } from "../auth/association-request";
import { pinOwnerLookup } from "./owner-lookup";
import { adminProject, BuildForbidden, ownerMode, validBuildCredential, type BuildAdmin } from "./project-access";
import { loadPublicationMap, summarizePublicationMaps } from "./publication-map";
import { observationId } from "./publication-map-evidence";
import { publicationSummaryFor, type PublicationEdition } from "./publication-summary-api";
import type { ReviewHistoryEntry } from "./review-note-history";

// An explicit ordered pair and one dedicated verification key. No discovery,
// current release fallback, or reuse of other Build credentials.
function selection() {
  const earlier = process.env.DEARBUILD_PUBLICATION_EARLIER_ID;
  const later = process.env.DEARBUILD_PUBLICATION_LATER_ID;
  const id = process.env.DEARBUILD_PUBLICATION_KEY_ID;
  const key = process.env.DEARBUILD_PUBLICATION_KEY;
  if (!earlier || !later || earlier === later || !observationId.safeParse(earlier).success ||
      !observationId.safeParse(later).success || !id || !/^[A-Za-z0-9_-]{1,48}$/.test(id) ||
      !validBuildCredential(key) || [process.env.BUILD_WORKER_HTTP_SECRET, process.env.BUILD_WORKER_SECRET,
        process.env.BUILD_EXTERNAL_SECRET, process.env.DEARBUILD_ASSOCIATION_REVIEW_KEY].includes(key)) return null;
  return { earlier, later, id, key };
}

const override = /^x(?:dearbuild|build|estio|publication|observation|earlier|later|edition|project|session|actor|source|key|apikey|credential|token)/;

function publicationAccess() {
  const mode = ownerMode();
  if (mode === "normal" && process.env.DEARBUILD_OWNER_MEMORY_ENABLED === "1") return "normal";
  if (mode === "lookup" && process.env.DEARBUILD_OWNER_COMPARISON_ENABLED === "1") return "lookup";
  return null;
}

// GET can omit Origin. Next can supply its listener port because the proxy
// only sets the public port for selected POSTs. Neither form grants access.
export async function pinPublicationAvailability(request: Request, issue: () => Promise<BuildAdmin | null>) {
  const selected = selection();
  const mode = publicationAccess();
  if (!selected || !mode) return null;
  const h = request.headers, { port } = new URL(request.url);
  const listener = port && request.url === "https://localhost:" + port + "/api/build";
  const forwarded = h.get("x-forwarded-port");
  if (request.method !== "GET" || h.get("host") !== "estio.co" || h.has("forwarded") ||
      (!listener && request.url !== "https://estio.co/api/build") ||
      h.get("x-forwarded-host") !== "estio.co" || h.get("x-forwarded-proto") !== "https" ||
      (forwarded !== null && forwarded !== "443" && !(listener && forwarded === port))) return null;
  for (const name of h.keys()) {
    if (override.test(name.replace(/[-_.]/g, ""))) return null;
  }
  const { check } = await pinOwnerLookup(request, issue);
  return async () => {
    await check();
    return mode === publicationAccess() &&
      isDeepStrictEqual(selected, selection());
  };
}

function checkRequest(request: Request) {
  const h = request.headers, url = new URL(request.url);
  // Next can supply its internal listener URL behind the Estio proxy.
  const path = "/api/build/product-memory";
  if (request.method !== "POST" || !associationAuthority(h) ||
      (request.url !== "https://estio.co" + path && !(url.port && h.get("x-forwarded-port") === "443" &&
        request.url === "https://localhost:" + url.port + path))) throw new BuildForbidden();
  for (const name of h.keys()) {
    if (override.test(name.replace(/[-_.]/g, ""))) throw new BuildForbidden();
  }
}

// The action is unknown until the body finishes. Only the comparison consumes
// this pin or its failure. The authority statements commit before streaming.
export async function pinPublicationOwner({ request, actor, sessionId }: ReviewHistoryEntry) {
  const selected = selection();
  const mode = publicationAccess();
  if (!selected || !mode) return null;
  let check: () => Promise<void>;
  try {
    checkRequest(request);
    adminProject(actor, mode === "lookup" ? "read" : "write");
    ({ check } = await pinOwnerLookup(request, async () => actor, sessionId));
  } catch (error) {
    return async () => { throw error; };
  }

  async function authorize() {
    await check();
    if (publicationAccess() !== mode) throw new BuildForbidden();
  }

  return async (edition: PublicationEdition) => {
    await authorize();
    if (!isDeepStrictEqual(selected, selection())) return null;
    const keys = { active: { id: selected.id, key: createSecretKey(Buffer.from(selected.key, "hex")) }, verifyOnly: [] };
    try {
      const earlier = await loadPublicationMap(actor, keys, selected.earlier);
      const later = await loadPublicationMap(actor, keys, selected.later);
      const result = await summarizePublicationMaps(actor, earlier, later, edition);
      return publicationSummaryFor(edition).parse(result);
    } finally {
      // The summary deliberately conflates missing evidence and failed authority.
      await authorize();
      if (!isDeepStrictEqual(selected, selection())) throw new Error("Publication selection changed");
    }
  };
}
