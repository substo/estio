import "server-only";
import { createHash } from "node:crypto";
import { constants, open } from "node:fs/promises";
import { renderAgentEvidence, type readAgentBriefing } from "./agent-briefing";
import { briefingLimits } from "./briefing-query";
import { differences } from "./library-check-api";
import { pairedRule, type OwnerRead } from "./library-owner-check-api";
import { checkBundle } from "./library-proof";
import { readLocalReleaseEvidence } from "./release-evidence";

export { checkBundle };

type Edition = "estio" | "substo";
type Briefing = Exclude<Awaited<ReturnType<typeof readAgentBriefing>>,{status:"denied"}>;
const digest = (s:string) => createHash("sha256").update(s).digest("hex");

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

// Project only the measured criteria for the exact decision visible in this
// read. Do not fetch extra journal records to fill omissions or expose keys.
export async function ownerLibraryReading(guidance:OwnerRead, expectedVersion?:string) {
  if (guidance.status!=="found" && guidance.status!=="advisory") return guidance;
  const observation=await currentLibraryCheck(guidance.subject.app,guidance.subject.id);
  if (!observation || (expectedVersion !== undefined && expectedVersion !== observation.version)) return guidance;
  const {mapping, result:check}=observation;
  const sample={feature:mapping.feature,revision:mapping.revision,check};
  const rule=pairedRule(guidance,sample);
  return rule && digest(rule.text)===mapping.textDigest ? {guidance,sample} : guidance;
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
