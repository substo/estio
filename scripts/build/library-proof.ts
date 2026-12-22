/** Prepare redacted statements for two independent signers. No network or private keys. */
import { createHash } from "node:crypto";
import { z } from "zod";
import { checkBundle, mapping, sample } from "../../lib/build/library-proof";
import { publication } from "../../lib/build/release-publication";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const evidence = z.object({
  requestKeyDigest: digest,
  returnedSourceDigest: digest,
  originalNotesDigest: digest,
  activeSourceDigests: z.array(digest).min(1).max(2),
  rowsDigest: digest,
}).strict().refine(row => new Set(row.activeSourceDigests).size === row.activeSourceDigests.length &&
  row.activeSourceDigests.includes(row.returnedSourceDigest));
const measurement = sample.pick({project:true, feature:true, revision:true, edition:true,
  scenario:true, release:true, checkedAt:true, test:true}).extend({
  original:evidence, repeat:evidence, retry:evidence,
});
const snapshot = z.object({
  stage:z.enum(["original","repeat","retry"]), edition:sample.shape.edition,
  capturedAt:z.string().datetime({precision:3}), scopeDigest:digest, evidence,
}).strict();
const series = measurement.omit({checkedAt:true,original:true,repeat:true,retry:true}).extend({
  snapshots:z.tuple([snapshot,snapshot,snapshot]),
});
const rule = mapping.omit({textDigest:true,kind:true}).extend({
  acceptedText:z.string().min(1).max(4000).refine(text=>!!text.trim() && !/[\0\ud800-\udfff]/u.test(text)),
});
const assembly = z.object({
  release:publication, edition:sample.shape.edition, mapping, sample,
  ownerSignature:z.string(), testSignature:z.string(),
}).strict();

export function prepare(action:string, input:unknown, now=Date.now()) {
  if(action==="measure") {
    const {snapshots,...pin}=series.parse(input);
    const [original,repeat,retry]=snapshots;
    const start=Date.parse(original.capturedAt), end=Date.parse(retry.capturedAt);
    // Round up the release boundary when publication has sub-millisecond precision.
    const micros=pin.release.at.match(/\.(\d{6})\+/)?.[1];
    const earliest=Date.parse(pin.release.at)+(micros && Number(micros.slice(3))>0 ? 1 : 0);
    if(snapshots.some((s,i)=>s.edition!==pin.edition || s.scopeDigest!==original.scopeDigest ||
        s.stage!==(["original","repeat","retry"] as const)[i] ||
        (i>0 && Date.parse(s.capturedAt)<=Date.parse(snapshots[i-1].capturedAt))) ||
        start<earliest || end>now || now-start>86400000 ||
        original.evidence.rowsDigest===repeat.evidence.rowsDigest ||
        !retry.evidence.activeSourceDigests.includes(original.evidence.returnedSourceDigest))
      throw Error("Inconsistent Studio snapshots");
    return prepare("observation",{...pin,checkedAt:retry.capturedAt,
      original:original.evidence,repeat:repeat.evidence,retry:retry.evidence},now);
  }
  if(action==="criteria") {
    const {acceptedText,...pin}=rule.parse(input);
    if((pin.scope!=="both" && pin.scope!==pin.edition) || Object.values(pin.criteria).every(v=>v==="unspecified"))
      throw Error("Missing criterion");
    return JSON.stringify(mapping.parse({...pin,kind:"owner-criteria-v1",
      textDigest:createHash("sha256").update(acceptedText).digest("hex")}));
  }
  if(action==="observation") {
    const {original,repeat,retry,...pin}=measurement.parse(input);
    const first=original.returnedSourceDigest;
    const time=Date.parse(pin.checkedAt);
    if(original.activeSourceDigests.length!==1 || original.requestKeyDigest===repeat.requestKeyDigest ||
        repeat.requestKeyDigest!==retry.requestKeyDigest || !repeat.activeSourceDigests.includes(first) ||
        !retry.activeSourceDigests.includes(first) ||
        (repeat.activeSourceDigests.length===1)!==(repeat.returnedSourceDigest===first) ||
        time<Date.parse(pin.release.at) || time>now || now-time>86400000) throw Error("Inconsistent observation");
    const sameRows=repeat.rowsDigest===retry.rowsDigest;
    if(sameRows && (repeat.originalNotesDigest!==retry.originalNotesDigest ||
        repeat.activeSourceDigests.length!==retry.activeSourceDigests.length ||
        !repeat.activeSourceDigests.every(id=>retry.activeSourceDigests.includes(id))))
      throw Error("Conflicting retry records");
    return JSON.stringify(sample.parse({...pin,kind:"serving-test-v1",activeSources:repeat.activeSourceDigests.length,
      returnedOriginal:repeat.returnedSourceDigest===first,
      notesRetained:[repeat,retry].every(row=>row.originalNotesDigest===original.originalNotesDigest),
      retryReturnedSame:repeat.returnedSourceDigest===retry.returnedSourceDigest, retryRowsUnchanged:sameRows}));
  }
  if(action==="assemble") {
    const {release,edition,mapping,ownerSignature,sample,testSignature}=assembly.parse(input);
    const result=JSON.stringify({mapping,ownerSignature,sample,testSignature});
    if(checkBundle(result,process.env.DEARBUILD_CRITERIA_PUBLIC_KEY??"",process.env.DEARBUILD_TEST_PUBLIC_KEY??"",
        edition,release,now)) return result;
  }
  throw Error("Invalid evidence");
}

async function main() {
  const chunks:Buffer[]=[];
  let length=0;
  for await (const chunk of process.stdin) {
    length+=chunk.length;
    if(length>65536) throw Error("Oversized input");
    chunks.push(chunk);
  }
  const raw=new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks));
  const input=JSON.parse(raw);
  const fields=(s:string)=>s.replace(/"(?:[^"\\]|\\.)*"/g,"").split(":").length;
  if(fields(raw)!==fields(JSON.stringify(input)) || process.argv.length!==3) throw Error("Invalid input");
  process.stdout.write(prepare(process.argv[2],input));
}

if(require.main===module) void main().catch(()=>{
  console.error("Library evidence rejected. Check the statement, release and signing keys.");
  process.exitCode=1;
});
