import { createHash } from "node:crypto";
import { z } from "zod";
import { firstQuestionStorage } from "../first-question-ledger";
import type { FirstQuestionLedger } from "../../../lib/build/new-conversation-bridge";
import type { SelectedRule } from "./first-question";
import type { QuestionContext } from "./question-context";

type Owner = {user:string; project:string; membership:string; days:number};
type Request = Owner & {
  device:string; repository:string; revision:string; policy:string;
  rule:SelectedRule; question:string; model:string; provider:string; context?:QuestionContext;
};
const day=86_400_000;
const name=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/);
const positive=z.number().int().safe().positive();
const receipt=z.object({
  at:positive.max(8_640_000_000_000_000),decision:positive,version:positive,
  provider:name,model:name,status:z.enum(["unconfirmed","accepted","completed"]),
  included:z.union([z.literal(0),z.literal(1)]).transform(value=>value===1),
}).strict();
export type QuestionReceipt=z.infer<typeof receipt>;

function digest(...values:unknown[]) {
  return createHash("sha256").update(JSON.stringify(["project-question-receipt-v1",...values])).digest("hex");
}

// Keep metadata separate from permanent replay keys. The enrollment is
// independently pinned. Nothing in this store can start or retry a question.
export function questionReceipts(directory:string,generation:string) {
  const storage=firstQuestionStorage(directory);
  storage.run(generation,db=>{
    db.exec(`CREATE TABLE IF NOT EXISTS question_receipt (
      approval TEXT PRIMARY KEY REFERENCES spent(digest),
      reservation TEXT UNIQUE NOT NULL REFERENCES spent(digest),
      thread TEXT UNIQUE NOT NULL REFERENCES spent(digest),
      event TEXT UNIQUE NOT NULL REFERENCES spent(digest),
      scope TEXT NOT NULL, feature TEXT NOT NULL, consent TEXT NOT NULL,
      at INTEGER NOT NULL, expires INTEGER NOT NULL,
      decision INTEGER NOT NULL, version INTEGER NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('unconfirmed','accepted','completed'))
    ) STRICT;
    CREATE INDEX IF NOT EXISTS question_history ON question_receipt(scope,feature,at DESC);
    CREATE INDEX IF NOT EXISTS question_expiry ON question_receipt(expires);`);
    // Older receipts always covered the rule and question alone.
    if(!db.prepare("PRAGMA table_info(question_receipt)").all().some(row=>row.name==="included"))
      db.exec("ALTER TABLE question_receipt ADD COLUMN included INTEGER NOT NULL DEFAULT 0 CHECK(included IN (0,1))");
    db.prepare("DELETE FROM question_receipt WHERE expires<=?").run(Date.now());
  });
  function scope(owner:Owner) {
    z.number().int().min(1).max(365).parse(owner.days);
    return digest("owner",generation,owner.user,owner.project,owner.membership);
  }
  function history(owner:Owner,feature?:string):QuestionReceipt[] {
    const key=scope(owner);
    return storage.run(generation,db=>{
      const now=Date.now();
      // Shorter retention also applies to the earlier receipts of this owner.
      db.prepare("UPDATE question_receipt SET expires=at+? WHERE scope=? AND expires>at+?")
        .run(owner.days*day,key,owner.days*day);
      db.prepare("DELETE FROM question_receipt WHERE expires<=?").run(now);
      if(!feature) return [];
      const rows=db.prepare(`SELECT at,decision,version,provider,model,status,included FROM question_receipt
        WHERE scope=? AND feature=? ORDER BY at DESC,rowid DESC LIMIT 20`).all(key,digest("feature",feature));
      return rows.map(row=>receipt.parse(row));
    });
  }
  function prepare(input:Request) {
    const key=scope(input);
    const {rule,model,provider}=input;
    let approval:string|undefined;
    const ledger:FirstQuestionLedger={
      claim(id,keys) {
        if(id!==generation || approval) return false;
        const ok=storage.claim(id,keys,db=>{
          const at=Date.now();
          const included=input.context?1:0;
          const {decision,version}=receipt.parse({
            at,decision:rule.number,version:rule.version,provider,model,status:"unconfirmed",included,
          });
          // Bind the exact disclosure and destination to this unique claim.
          // No prompt, decision text, actor ID, device ID or raw RPC ID is saved.
          const consent=digest("consent",keys,key,input.device,input.repository,input.revision,input.policy,
            rule.feature,version,decision,rule.rule,rule.reason,rule.source,input.question,provider,model,
            ...(input.context?[input.context]:[]));
          const row=db.prepare(`INSERT INTO question_receipt
            (approval,reservation,thread,event,scope,feature,consent,at,expires,decision,version,provider,model,status,included)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'unconfirmed',?)`)
            .run(...keys,key,digest("feature",rule.feature),consent,at,at+input.days*day,decision,version,provider,model,included);
          if(row.changes!==1) throw Error("Missing consent receipt");
        });
        if(ok) approval=keys[0];
        return ok;
      },
    };
    function advance(status:"accepted"|"completed") {
      const id=approval;
      if(!id) throw Error("Missing claim");
      storage.run(generation,db=>{
        const result=db.prepare(`UPDATE question_receipt SET status=?
          WHERE approval=? AND scope=? AND status=? AND expires>?`)
          .run(status,id,key,status==="accepted"?"unconfirmed":"accepted",Date.now());
        if(result.changes!==1) throw Error("Question receipt unavailable");
      });
    }
    return {ledger,advance};
  }
  return {history,prepare};
}

export type QuestionReceipts=ReturnType<typeof questionReceipts>;
