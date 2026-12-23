// Shared by the read-only server and the offline evidence preparation tool.
// This module accepts public keys only.
import { createHash, createPublicKey, verify } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { id } from "./contract";
import { checkCriteria, libraryCheck } from "./library-check-api";
import { instant, publication, type Publication } from "./release-publication";

const version = z.number().int().positive().max(2147483647);
const scope = z.object({
  project:z.literal("estio-pilot"), feature:z.literal("pilot-20261220-studio-source-import"), revision:version,
  edition:z.enum(["estio","substo"]), scenario:z.literal("library-video-import"),
}).strict();
const citation = z.object({recordId:id, revision:version}).strict();
export const mapping = scope.extend({
  kind:z.literal("owner-criteria-v1"), decision:citation, feedback:citation,
  scope:z.enum(["estio","substo","both"]), textDigest:z.string().regex(/^[a-f0-9]{64}$/),
  criteria:checkCriteria,
});
export const sample = scope.extend({
  kind:z.literal("serving-test-v1"), release:publication, checkedAt:z.string().datetime(),
  test:z.string().regex(/^[a-f0-9]{40}$/), activeSources:z.union([z.literal(1),z.literal(2)]),
  returnedOriginal:z.boolean(), notesRetained:z.boolean(), retryReturnedSame:z.boolean(), retryRowsUnchanged:z.boolean(),
});
const signature = z.string().regex(/^[A-Za-z0-9_-]{86}$/);
const bundle = z.object({ mapping, ownerSignature:signature, sample, testSignature:signature }).strict();
type Edition = z.infer<typeof scope>["edition"];
const digest = (s:string) => createHash("sha256").update(s).digest("hex");

// The first snapshot and the signed result must both be in the observation
// window. Never round a future measurement down to the current millisecond.
export function inObservationWindow(release:Publication, at:string, now:number) {
  if (!Number.isSafeInteger(now)) return false;
  const checked = instant(at);
  return checked >= instant(release.at) && checked <= instant(new Date(now).toISOString()) &&
    checked >= instant(new Date(now-86400000).toISOString());
}

function publicKey(value:string) {
  if (!/^[A-Za-z0-9_-]{59}$/.test(value)) throw Error("Invalid verification key");
  const key = createPublicKey({key:Buffer.from(value,"base64url"),format:"der",type:"spki"});
  if (key.asymmetricKeyType!=="ed25519" || key.export({format:"der",type:"spki"}).toString("base64url")!==value)
    throw Error("Invalid verification key");
  return key;
}

// Accept two independent, canonical statements. The owner maps an approved
// decision to criteria. A test operator reports the measured values only.
export function checkBundle(raw:string, owner:string, operator:string, edition:Edition, release:Publication, now:number) {
  try {
    if (owner===operator || !Number.isFinite(now) || Buffer.byteLength(raw)>8192) return;
    const value = bundle.parse(JSON.parse(raw));
    if (JSON.stringify(value)!==raw) return;
    const {mapping:m,sample:s} = value;
    if (m.edition!==edition || s.edition!==edition || m.revision!==s.revision ||
        (m.scope!=="both" && m.scope!==edition) || !isDeepStrictEqual(s.release,publication.parse(release)) ||
        (s.activeSources===1)!==s.returnedOriginal || Object.values(m.criteria).every(v=>v==="unspecified")) return;
    if (!inObservationWindow(release,s.checkedAt,now)) return;
    for (const [statement, key, proof] of [[m,owner,value.ownerSignature],[s,operator,value.testSignature]] as const) {
      const bytes = Buffer.from(proof,"base64url");
      if (bytes.toString("base64url")!==proof ||
          !verify(null,Buffer.from(JSON.stringify(statement)),publicKey(key),bytes)) return;
    }
    const result = libraryCheck.parse({
      scenario:s.scenario,status:"sampled",checkedAt:s.checkedAt,release:s.release.revision,test:s.test,
      edition,scope:m.scope,decision:m.decision,feedback:m.feedback,criteria:m.criteria,
      observed:{source:s.returnedOriginal?"reuse":"separate",notes:s.notesRetained?"retained":"changed",
        retry:s.retryReturnedSame && s.retryRowsUnchanged?"unchanged":"changed"},
    });
    return {result,version:digest(raw),mapping:m};
  } catch { return; }
}
