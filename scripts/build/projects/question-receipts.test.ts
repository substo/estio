import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { privateLedger } from "../../../lib/build/first-question-ledger.test.fixture";
import { questionReceipts } from "./question-receipts";

const request=()=>({
  user:"example-private-owner",project:"project-"+randomUUID(),membership:randomUUID(),days:3,
  device:randomUUID(),repository:"example.invalid/sample",revision:"a".repeat(40),policy:randomUUID(),
  provider:"fixture",model:"local-test",question:"Which private rule applies?",
  rule:{feature:randomUUID(),version:2,number:4,rule:"Keep private notes",reason:"Original evidence",source:"Private feedback"},
});
const keys=()=>Array.from({length:4},()=>randomBytes(32).toString("hex"));

test("a fresh console finds the consent and exact delivery stage after a process interruption",t=>{
  const {directory,generation,ledger}=privateLedger(t);
  const input=request();
  for(const status of ["unconfirmed","accepted","completed"]) {
    const batch=keys();
    const script=`
      const {questionReceipts}=require("./scripts/build/projects/question-receipts.ts");
      const {directory,generation,batch,input,status}=JSON.parse(process.argv[1]);
      const attempt=questionReceipts(directory,generation).prepare(input);
      if(!attempt.ledger.claim(generation,batch)) process.exit(1);
      if(status!=="unconfirmed") attempt.advance("accepted");
      if(status==="completed") attempt.advance("completed");
      process.kill(process.pid,"SIGKILL");
    `;
    const result=spawnSync(process.execPath,["--import","tsx","-e",script,
      JSON.stringify({directory,generation,batch,input,status})],{
      env:{NODE_ENV:"test",TSX_DISABLE_CACHE:"1"},timeout:15000,
    });
    assert.equal(result.signal,"SIGKILL",String(result.stderr));
    const book=questionReceipts(directory,generation);
    const rows=book.history(input,input.rule.feature);
    assert.equal(rows[0].status,status);
    assert.deepEqual(Object.keys(rows[0]).sort(),["at","decision","included","model","provider","status","version"]);
    assert.equal(rows[0].included,false);
    assert.equal(ledger.claim(generation,batch),false);
    assert.equal(book.prepare(input).ledger.claim(generation,batch),false);
    for(const field of ["user","membership","project"])
      assert.deepEqual(book.history({...input,[field]:randomUUID()},input.rule.feature),[]);
    assert.deepEqual(book.history(input,randomUUID()),[]);
  }
  assert.throws(()=>questionReceipts(directory,randomUUID()));
  const db=new DatabaseSync(join(directory,"first-question.sqlite"),{readOnly:true});
  try {
    const rows=db.prepare("SELECT * FROM question_receipt").all();
    assert.equal(rows.length,3);
    assert.equal(new Set(rows.map(r=>r.consent)).size,3);
    for(const text of [input.user,input.project,input.membership,input.device,input.repository,input.revision,
      input.question,input.rule.feature,input.rule.rule,input.rule.reason,input.rule.source])
      assert.ok(!JSON.stringify(rows).includes(text));
  } finally {db.close();}
});

test("receipt failure rolls back every key, and expiry cannot authorize a second send",t=>{
  const {directory,generation,ledger}=privateLedger(t);
  const book=questionReceipts(directory,generation);
  const input=request();
  const db=new DatabaseSync(join(directory,"first-question.sqlite"));
  t.after(()=>db.close());
  const batch=keys();
  const attempt=book.prepare(input);
  db.exec("CREATE TRIGGER refuse BEFORE INSERT ON question_receipt BEGIN SELECT RAISE(ABORT,'fixture'); END;");
  assert.equal(attempt.ledger.claim(generation,batch),false);
  assert.throws(()=>attempt.advance("accepted"));
  assert.equal(db.prepare("SELECT count(*) AS n FROM spent").get()?.n,0);
  db.exec("DROP TRIGGER refuse");
  assert.ok(attempt.ledger.claim(generation,batch));
  assert.throws(()=>attempt.advance("completed"));
  attempt.advance("accepted");
  assert.throws(()=>attempt.advance("accepted"));
  attempt.advance("completed");
  assert.throws(()=>attempt.advance("completed"));
  db.exec("UPDATE question_receipt SET at=at-172800000, expires=expires-172800000");
  assert.equal(book.history(input,input.rule.feature).length,1);
  assert.deepEqual(book.history({...input,days:1},input.rule.feature),[]);
  assert.deepEqual(book.history(input,input.rule.feature),[]);
  assert.equal(ledger.claim(generation,batch),false);
  assert.equal(db.prepare("SELECT count(*) AS n FROM spent").get()?.n,4);
});

test("recent receipts place the newest decision first and limit each feature to 20 results",t=>{
  const {directory,generation}=privateLedger(t);
  const book=questionReceipts(directory,generation);
  const input=request();
  for(let number=1;number<=23;number++) {
    const attempt=book.prepare({...input,rule:{...input.rule,number}});
    assert.ok(attempt.ledger.claim(generation,keys()));
  }
  const receipts=book.history(input,input.rule.feature);
  assert.deepEqual(receipts.map(row=>row.decision),Array.from({length:20},(_,i)=>23-i));
});

test("upgrading a receipt store preserves old approvals without attributing work to them",t=>{
  const {directory,generation,ledger}=privateLedger(t);
  const original=questionReceipts(directory,generation);
  const input=request();
  const batch=keys();
  assert.ok(original.prepare(input).ledger.claim(generation,batch));
  const db=new DatabaseSync(join(directory,"first-question.sqlite"));
  t.after(()=>db.close());
  db.exec("ALTER TABLE question_receipt DROP COLUMN included");
  const upgraded=questionReceipts(directory,generation);
  const context={outcome:"Internal goal",success:"Private measurement",name:"Import",purpose:"Save a source",
    partial:false,registrations:[{outcome:"Internal registration",latestCheck:{status:"missing" as const}}]};
  assert.ok(upgraded.prepare({...input,context}).ledger.claim(generation,keys()));
  const rows=upgraded.history(input,input.rule.feature);
  assert.deepEqual(rows.map(row=>row.included),[true,false]);
  assert.equal(ledger.claim(generation,batch),false);
  const stored=JSON.stringify(db.prepare("SELECT * FROM question_receipt").all());
  for(const value of [context.outcome,context.success,context.registrations[0].outcome])
    assert.ok(!stored.includes(value));
});
