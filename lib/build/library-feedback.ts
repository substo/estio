import "server-only";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { cookies } from "next/headers";
import { ACTIVE_LOCATION_COOKIE } from "../auth/active-location";
import { resolveTenantContext } from "../auth/tenant-context";
import db from "../db";
import { getDearBuildAdminContext } from "./access";
import { feedbackDraft, feedbackPath, feedbackRequest, feedbackSelection, type FeedbackDraft, type FeedbackOffer } from "./library-feedback-api";
import { ownerFeedbackEnabled, ownerFilingEnabled } from "./owner-filing-access";
import { readOwnerRequest } from "./owner-request";
import { adminProject, BuildForbidden, projectIdOf, withOwnerLookup } from "./project-access";
import { readLocalReleaseEvidence, sameLibraryPlacement } from "./release-evidence";
import type { Publication } from "./release-publication";
import { ownerLibraryRows } from "./review-authority";
import { appendReviewNoteAssociation, associationEvidenceDigest } from "./review-note-association-storage";
import { inspectLibraryLinks, libraryAssociationSnapshot } from "./review-note-features";
import { activeOwnerSession, lookupHistoryAvailable } from "./review-note-history";
import { reportedReviewNoteColumns, reviewNoteReceiptWhere } from "./review-note-storage";
import { BuildConflict, lockBuildLedger } from "./store";

const origin = "https://estio.co";
const editionKey = "estio";
const environment = "production";
const lifetime = 90_000;
// Only this process can authorize an insert. A restart needs another Prepare.
// Receipt recovery uses the immutable original, independent of this key.
const key = randomBytes(32);
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function requireOwner(value: unknown): asserts value {
  if (!value) throw new BuildForbidden();
}

async function currentPage() {
  requireOwner(ownerFeedbackEnabled());
  const { sessionId, userId } = await activeOwnerSession();
  const tenant = await resolveTenantContext();
  const locationId = tenant?.locationId;
  const selected = (await cookies()).getAll(ACTIVE_LOCATION_COOKIE);
  requireOwner(tenant?.app === editionKey && tenant.resolution.status === "authorized" &&
    tenant.resolution.clerkUserId === userId && locationId && selected.length <= 1 &&
    (!selected.length || selected[0].value === locationId));
  const evidence = await readLocalReleaseEvidence();
  requireOwner(evidence.status === "local-match");
  const release = evidence.current;
  // A stale-page detector, never a credential. Do not send tenant IDs to the picker.
  const page = digest(["library-owner-page-v1", userId, sessionId, locationId, release]);
  return { page, locationId, release, userId };
}

export async function feedbackPage(userId: string, locationId: string) {
  if (!ownerFeedbackEnabled()) return null;
  try {
    const actor = await getDearBuildAdminContext();
    if (!actor || actor.clerkUserId !== userId) return null;
    const owner = await db.buildProjectMember.findFirst({ where: {
      projectId: "estio-pilot", userId: actor.internalUserId, role: "OWNER", revokedAt: null,
    }, select: { role: true } });
    if (!owner) return null;
    const current = await currentPage();
    return current.locationId === locationId && current.userId === userId ? current.page : null;
  } catch { return null; }
}

type Tx = Prisma.TransactionClient;
const placements: Partial<Record<FeedbackDraft["target"],string>> = {
  "studio.library.add-source": "studio-source-import",
  "studio.library.add-source-empty": "studio-source-import",
  "studio.library.search": "studio-source-search",
  "studio.library": "studio-library",
};
// Read the page's eligible links together. The choice stays in the browser until Save.
async function suggestions(tx: Tx, projectId: string, release: Publication) {
  const offers=new Map<string, NonNullable<FeedbackOffer> & {id:string;revision:number}>();
  if (!ownerFilingEnabled()) return offers;
  const links = await inspectLibraryLinks(tx, projectId);
  if ("reason" in links || links.partial) return offers;
  // Use the same complete, confirmed choices as Saved comments. The owner
  // can explicitly choose an existing link even when the scan predates a
  // release. Only an unchanged verified placement can be preselected.
  const same = links.page.head === release.revision ||
    (links.candidates.some(c => c.link === "verified") && await sameLibraryPlacement(release,links.page.head));
  for (const [target,feature] of Object.entries(placements)) {
    const match = links.candidates.find(c => c.id === "pilot-20261220-" + feature);
    if (match) offers.set(target,{ id: match.id, revision: match.revision, name: match.name,
      verified: !links.descriptions.length && same && match.link === "verified", ...(!same && {differentRelease:true as const}),
      fingerprint: digest([target, links.page, links.links, release.revision, same, ...links.descriptions]) });
  }
  return offers;
}

function proof(draft: FeedbackDraft, authority: unknown, expires: number) {
  return createHmac("sha256", key).update(JSON.stringify(["owner-feedback-v1", draft, authority, expires])).digest();
}

function checkOrigin(request: Request) {
  const h = request.headers, url = new URL(request.url);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && ["3001","3002"].includes(url.port) &&
    ["http:", "https:"].includes(url.protocol);
  requireOwner((url.origin === origin || local) && request.url === url.origin + feedbackPath &&
    h.get("host") === "estio.co" && h.get("origin") === origin && h.get("sec-fetch-site") === "same-origin" &&
    h.get("x-forwarded-host") === "estio.co" && h.get("x-forwarded-proto") === "https" &&
    h.get("x-forwarded-port") === "443" && !h.has("forwarded") &&
    !h.has("x-studio-tenant") && !request.signal.aborted);
}

export async function ownerFeedback(request: Request) {
  checkOrigin(request);
  return withOwnerLookup(request, "POST", async (actor, check) => {
    requireOwner(await lookupHistoryAvailable(actor));
    const projectId = projectIdOf(adminProject(actor, "read"));
    const reviewerId = actor.internalUserId;
    const { page, release, locationId, userId } = await currentPage();
    requireOwner(actor.clerkUserId === userId);
    const before = await ownerLibraryRows(db, actor, locationId, false);
    const input = await readOwnerRequest(request, feedbackRequest);
    requireOwner(input.page === page);
    await check();
    return db.$transaction(async tx => {
      const writing = input.action === "save";
      if (writing) await lockBuildLedger(tx);
      async function recheck() {
        const current = await ownerLibraryRows(tx, actor, locationId, writing);
        requireOwner(digest(before) === digest(current));
        await check();
        requireOwner((await currentPage()).page === page);
      }
      await recheck();
      if (input.action === "inspect") {
        const offers = await suggestions(tx, projectId, release);
        return Object.fromEntries([...offers].map(([key,{name,fingerprint,verified,differentRelease}])=>
          [key,{name,fingerprint,verified,differentRelease}]));
      }
      // Project both requests into exactly the same field order for signing.
      const draft = feedbackDraft.strip().parse(input);
      const { eventId, target, viewport, comment, goal, filing } = draft;
      const note = { eventId, comment, ...(goal !== undefined && { goal }), selection: feedbackSelection(target, viewport) };
      const data = reportedReviewNoteColumns(Buffer.from(JSON.stringify(note)), {
        projectId, reviewerId, editionKey, origin, environment, release,
        sessionVerifier: digest(["owner-feedback-v1", page, eventId, filing]),
      });
      requireOwner(data);
      const prior = await tx.buildReviewNote.findUnique({ where: { projectId_eventId: { projectId, eventId } },
        select: { eventId: true } });
      if (prior) {
        const same = await tx.buildReviewNote.findUnique({ where: reviewNoteReceiptWhere(projectId, data), select: { eventId: true } });
        if (!same) throw new BuildConflict();
        return { saved: eventId };
      }
      const offer = filing ? (await suggestions(tx, projectId, release)).get(target) : null;
      if (filing && offer?.fingerprint !== filing) throw new BuildConflict();
      if (input.action === "prepare") {
        const expires = Date.now() + lifetime;
        return { expires, proof: proof(draft, before, expires).toString("hex") };
      }
      const { expires, proof: signature } = input.intent;
      requireOwner(expires > Date.now() && timingSafeEqual(proof(draft, before, expires), Buffer.from(signature, "hex")));
      await tx.buildReviewNote.create({ data });
      if (offer) {
        const scope = { projectId, eventId, authorId: reviewerId, editionKey } as const;
        const { review } = await libraryAssociationSnapshot(tx, projectId, {
          ...note, release, origin, environment, edition: editionKey, recordedAt: new Date().toISOString(),
        });
        if (!review || !ownerFilingEnabled()) throw new BuildConflict();
        await appendReviewNoteAssociation(tx, scope, {
          expectedRevision: 0, changeId: randomUUID(), disposition: "undecided",
          target: { id: offer.id, revision: offer.revision }, evidenceDigest: associationEvidenceDigest(scope, review),
        }, review);
      }
      await recheck();
      requireOwner(expires > Date.now());
      return { saved: eventId };
    }, { isolationLevel: "ReadCommitted", timeout: 8000 });
  });
}
