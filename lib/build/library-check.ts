import "server-only";
import { createHash, createPublicKey, verify } from "node:crypto";
import { constants, open } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { renderAgentEvidence, type readAgentBriefing } from "./agent-briefing";
import { briefingLimits } from "./briefing-query";
import { id } from "./contract";
import { checkCriteria, differences, libraryCheck } from "./library-check-api";
import { publication, type Publication } from "./release-publication";
import { readLocalReleaseEvidence } from "./release-evidence";

const version = z.number().int().positive().max(2147483647);
const scope = z.object({
  project:z.literal("estio-pilot"), feature:z.literal("pilot-20261220-studio-source-import"), revision:version,
  edition:z.enum(["estio","substo"]), scenario:z.literal("library-video-import"),
}).strict();
const citation = z.object({recordId:id, revision:version}).strict();
const mapping = scope.extend({
  kind:z.literal("owner-criteria-v1"), decision:citation, feedback:citation,
  scope:z.enum(["estio","substo","both"]), textDigest:z.string().regex(/^[a-f0-9]{64}$/),
  criteria:checkCriteria,
});
const sample = scope.extend({
  kind:z.literal("serving-test-v1"), release:publication, checkedAt:z.string().datetime(),
  test:z.string().regex(/^[a-f0-9]{40}$/), activeSources:z.union([z.literal(1),z.literal(2)]),
  returnedOriginal:z.boolean(), notesRetained:z.boolean(), retryReturnedSame:z.boolean(), retryRowsUnchanged:z.boolean(),
});
const signature = z.string().regex(/^[A-Za-z0-9_-]{86}$/);
const bundle = z.object({ mapping, ownerSignature:signature, sample, testSignature:signature }).strict();
type Edition = z.infer<typeof scope>["edition"];
type Briefing = Exclude<Awaited<ReturnType<typeof readAgentBriefing>>,{status:"denied"}>;
const digest = (s:string) => createHash("sha256").update(s).digest("hex");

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
    const checked = Date.parse(s.checkedAt);
    if (checked<Date.parse(release.at) || checked>now || now-checked>24*3600_000) return;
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

export async function currentLibraryCheck(edition:Edition, product:string|null) {
  if (product && product!=="pilot-20261220-studio-source-import") return;
  const owner=process.env.DEARBUILD_CRITERIA_PUBLIC_KEY, operator=process.env.DEARBUILD_TEST_PUBLIC_KEY;
  if (!owner || !operator || process.env.DEARBUILD_LIBRARY_CHECKS_ENABLED!=="1") return;
  try {
    const file = await open("/home/martin/.deploy-state/dearbuild-checks/"+edition+".json",
      constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try {
      const before = await file.stat({bigint:true});
      if (!before.isFile() || before.size>BigInt(8192) || before.nlink!==BigInt(1) || (before.mode & BigInt(0o022))!==BigInt(0)) return;
      const bytes = Buffer.alloc(8193);
      const {bytesRead} = await file.read(bytes,0,bytes.length,0);
      if (BigInt(bytesRead)!==before.size) return;
      const release = await readLocalReleaseEvidence();
      const after = await file.stat({bigint:true});
      if (before.ctimeNs!==after.ctimeNs || release.status!=="local-match") return;
      return checkBundle(new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,bytesRead)),
        owner,operator,edition,release.current,Date.now());
    } finally { await file.close(); }
  } catch { return; }
}

export function checkedBriefing(read:Briefing, observation:ReturnType<typeof checkBundle>) {
  if (!observation || !("subject" in read) || (read.status!=="found" && read.status!=="advisory") ||
      read.scopes.some(s=>s.omitted>0) || read.subject.kind!=="feature") return;
  const {result,mapping:m} = observation;
  if (read.subject.id!==m.feature || read.subject.revision!==m.revision || read.subject.app!==m.edition) return;
  const decisions = read.scopes.flatMap(scope=>scope.accepted).filter(item=>item.kind==="decision");
  const matches = (ref:typeof decisions[number]["citation"], target:typeof m.decision) => ref.projectId===m.project &&
    ref.subjectId===m.feature && ref.app===m.scope && ref.recordId===target.recordId && ref.revision===target.revision;
  const selected=decisions.filter(unit=>matches(unit.citation,m.decision) &&
    matches(unit.feedbackCitation,m.feedback) && digest(unit.text)===m.textDigest);
  if (selected.length!==1) return;
  const changes = differences(result);
  // Only an already projected decision can receive a check. No signed text,
  // URLs, account identifiers or original feedback are copied into the prompt.
  const {promptBlock, ...data} = read;
  if (promptBlock!==renderAgentEvidence(data)) return;
  const evidence = "Cite the dated release and test for this one sample. Flag differences. Do not infer current behavior beyond it.\n"+
    renderAgentEvidence({...data, release:result, differences:changes});
  // A full block must never erase the need for review. Keep complete original
  // citations and prevent progression until the owner can review the check.
  const oversize=Buffer.byteLength(evidence)>briefingLimits.evidenceBytes;
  return {evidence:oversize ? promptBlock : evidence,conflict:changes.length>0,oversize};
}
