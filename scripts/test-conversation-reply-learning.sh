#!/usr/bin/env bash
# Start a socket-only PostgreSQL instance. Stub authentication, cache invalidation and AI calls.
set -euo pipefail
cd "$(dirname "$0")/.."
unset DIRECT_URL NODE_OPTIONS PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
tmp=$(mktemp -d /tmp/conversations-pg.XXXXXX)
export PGHOST="$tmp" PGUSER=conv_test PGPORT=57342 PGDATABASE=postgres
initdb -D "$tmp/data" -U "$PGUSER" -A trust --no-sync --locale=C -E UTF8 > "$tmp/setup.log"
pg_ctl -D "$tmp/data" -o "-h '' -p $PGPORT -k $tmp -c shared_buffers=12MB -c timezone=UTC" -l "$tmp/server.log" -w start
trap 'pg_ctl -D "$tmp/data" -m fast -w stop && python3 -c "import shutil,sys;shutil.rmtree(sys.argv[1])" "$tmp"' EXIT
export DATABASE_URL="postgresql://$PGUSER@localhost:$PGPORT/postgres?host=$tmp&connection_limit=1"
psql -v ON_ERROR_STOP=1 -c 'CREATE TABLE "User" (id text primary key)' -c "INSERT INTO \"User\" VALUES ('operator')" -f prisma/migrations/20260308140000_settings_platform/migration.sql >/dev/null
psql -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE "Contact" (id text primary key,"locationId" text,"assignedUserId" text, "firstName" text, "preferredLang" text);
INSERT INTO "Contact" VALUES ('contact','brand','operator'), ('second','brand','operator');
CREATE TABLE "Conversation" (id text primary key,"locationId" text,"contactId" text default 'contact',"deletedAt" timestamp,
    "lastMessageAt" timestamp(3) default now(), "updatedAt" timestamp, "replyLanguageOverride" text,
    "promptTokens" int default 0, "completionTokens" int default 0, "totalTokens" int default 0, "totalCost" float default 0);
CREATE TABLE "AgentExecution" (id text primary key, "locationId" text, "conversationId" text, "sourceType" text,
    "traceId" text, "spanId" text, "taskId" text, "taskTitle" text, "taskStatus" text, status text,
    "skillName" text, "thoughtSummary" text, "draftReply" text, model text,
    "promptTokens" int, "completionTokens" int, "totalTokens" int, cost float, "latencyMs" int, "createdAt" timestamp);
SQL
sed -n '/^CREATE TABLE "agent_feedback"/,/^);/p' prisma/migrations/20260615120000_agent_feedback_learning/migration.sql | psql -v ON_ERROR_STOP=1
psql -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE "Message" (id text primary key,"conversationId" text, "createdAt" timestamp,body text, type text, direction text, source text,status text);
INSERT INTO "Conversation" VALUES ('thread','brand','contact'), ('other-chat','brand','second');
INSERT INTO "Message" VALUES ('question','thread',now(),'How much for a collaboration?','SMS','inbound', NULL, 'received');
SQL
printf '%s\n' 'const name=require.resolve("server-only",{paths:[process.cwd()]}); require.cache[name]={exports:{}};' > "$tmp/test.cjs"
NODE_ENV=test NODE_OPTIONS="--require=$tmp/test.cjs" node_modules/.bin/tsx -e '
import db from "./lib/db";
import { settingsService } from "./lib/settings/service";
import { readReplyRules,replyDocument,resolveReplyGuidance } from "./lib/conversations/reply-guidance";
import assert from "node:assert/strict";
async function run(){
const initial=await readReplyRules("brand");
assert.equal(initial.version,0);
const write=(style)=>settingsService.upsertDocument({...replyDocument("brand"),actorUserId:"operator",expectedVersion:0,payload:{...initial.payload,style,setup:{role:"creator",profileVersion:3},instructions:{partnership:"Ask about usage rights"},followUpDays:4}});
const writes=await Promise.allSettled([write("Warm"),write("Formal")]);
assert.equal(writes.filter(w=>w.status==="fulfilled").length,1);
assert.match(writes.find(w=>w.status==="rejected").reason.message,/version conflict/);
await db.$disconnect();
const stored=await readReplyRules("brand");
assert.equal(stored.version,1);
assert.equal(stored.payload.followUpDays,4);
assert.equal((await readReplyRules("other")).version,0);
assert.equal(await db.settingsAuditLog.count(),1);
const result=await resolveReplyGuidance({locationId:"brand",conversationId:"thread",realm:"substo",instruction:"Reply"});
assert.equal(result.selectedSkillId,"partnership");
assert.ok(result.teamGuidance.includes(stored.payload.style));
assert.match(result.teamGuidance,/Ask about usage rights/);
function stub(name, exports){require.cache[require.resolve(name)]={exports,loaded:true}}
let role="ADMIN",actor=false;
stub("@clerk/nextjs/server",{auth:async()=>({actor})});
stub("@/lib/auth/crm-action-guard",{assertCrmActionAllowed:async()=>{}});
stub("@/lib/auth/active-location",{resolveActiveLocation:async()=>({user:{id:"operator"},role,location:{id:"brand",authRealm:"substo"}})});
stub("next/cache",{revalidatePath:()=>{},unstable_cache:fn=>fn});
stub("@/app/(main)/settings/_components/context",{requireSettingsContext:async()=>({app:"substo",access:{role,locationId:"brand"}})});
stub("@/lib/contacts/active-location-access",{getActiveContactsAccess:async()=>({internalUserId:"operator",locationId:"brand",role}),buildContactManageWhere:()=>({locationId:"brand",assignedUserId:"operator"})});
const prompts=[];
stub("@/lib/ai/llm",{callLLMWithMetadata:async (_,system,user,options)=>{
    assert.equal(options.store,false);
    prompts.push({system,user});
    return {text:"Example draft",model:"fixture",provider:"fixture",usage:{promptTokens:2,completionTokens:1}};
},routeUsageMetadata:()=>({})});
stub("@/lib/ai/usage-metering",{securelyRecordConversationAiUsage:async()=>{},securelyRecordAiUsage:async()=>{}});
const { generateSubstoComposerDraft }=require("@/lib/conversations/composer-draft");
const actions=require("@/app/(main)/settings/conversations/actions");
const feedback=require("@/app/(main)/admin/conversations/reply-learning-actions");
const args=["thread","contact"];
const draft=()=>resolveReplyGuidance({locationId:"brand",conversationId:"thread",contactId:"contact",realm:"substo",instruction:"Reply"});
async function capture(conversationId="thread",contactId="contact") {
    const target=await db.conversation.findFirstOrThrow({where:{id:conversationId,locationId:"brand",contactId},
        select:{lastMessageAt:true}});
    const guidance=await resolveReplyGuidance({locationId:"brand",conversationId,contactId,realm:"substo",instruction:"Reply"});
    const count=prompts.length;
    await generateSubstoComposerDraft({...target,realm:"substo",locationId:"brand",userId:"operator",conversationId,contactId,
        contactWhere:{locationId:"brand",assignedUserId:"operator"}},guidance.instruction,undefined,{},guidance.teamGuidance,
        {skillName:guidance.selectedSkillId,summary:guidance.summary});
    assert.equal(prompts.length,count+1);
    assert.doesNotMatch(prompts.at(-1).user,/Use Celsius|Use short words|Ask about usage rights/);
    return prompts.at(-1).system;
}
const set=feedback.saveContactReplyPreference, get=feedback.getContactReplyPreference;
assert.deepEqual(await get(...args),{text:"",version:null});
const pref=await set(...args,"Use Celsius",null);
assert.equal(pref.success,true);
await db.$disconnect();
assert.match(await capture(),/Use Celsius/);
assert.doesNotMatch(await capture("other-chat","second"),/Use Celsius/);
assert.deepEqual(await get("other-chat","second"),{text:"",version:null});
await assert.rejects(get("other-chat","contact"));
assert.equal((await set("thread","second","Leaked preference",null)).success,false);
assert.equal((await feedback.proposeReplyRule("thread","second","Wrong participant")).success,false);
assert.equal(await db.agentFeedback.count(),1);
assert.equal((await set(...args,"Use Fahrenheit",null)).success,false);
assert.ok((await set(...args,"",pref.version)).success);
assert.equal((await set(...args,"Stale",pref.version)).success,false);
assert.doesNotMatch((await draft()).teamGuidance,/Celsius|Fahrenheit|Stale/);
assert.equal((await feedback.proposeReplyRule(...args,"Use short words")).success,true);
assert.equal((await feedback.proposeReplyRule(...args,"Use short words")).success,false);
const before=await capture();
assert.doesNotMatch(before,/Use short words/);
const report=await actions.listReplyProposals("brand");
assert.equal(report.pending.length,1);
const id=report.pending[0].id;
const proposal=await db.agentFeedback.findUniqueOrThrow({where:{id},select:{
    aiOutput:true,humanOutput:true,conversationId:true,contactId:true,metadata:true,analyzed:true}});
assert.deepEqual(proposal,{aiOutput:null,humanOutput:null,conversationId:null,contactId:null,metadata:{userId:"operator"},analyzed:true});
const sample="Are you available for a collaboration?";
for(const style of [stored.payload.style,stored.payload.style+"\nUse short words"]){
    assert.ok((await actions.testReplySample("brand",{...stored.payload,style},sample)).success);
    assert.equal(prompts.at(-1).system.includes("Use short words"),style.includes("Use short words"));
    assert.deepEqual(JSON.parse(prompts.at(-1).user),{sample});
}
assert.equal(await capture(),before);
assert.equal((await actions.listReplyProposals("other")).success,false);
actor=true;
await assert.rejects(get(...args));
assert.equal((await actions.reviewReplyProposal("brand",id,1,"approve")).success,false);
actor=false;
const review=(version)=>actions.reviewReplyProposal("brand",id,version,"approve");
role="MEMBER";assert.equal((await review(1)).success,false);
role="ADMIN";assert.equal((await review(0)).success,false);
assert.equal((await actions.listReplyProposals("brand")).pending.length,1);
const approved=await review(1);
assert.equal(approved.success,true);
assert.equal((await review(2)).success,false);
assert.deepEqual((await readReplyRules("brand")).payload,{...stored.payload,style:stored.payload.style+"\nUse short words"});
await db.$disconnect();
assert.match(await capture(),/Use short words/);
assert.match(await capture("other-chat","second"),/Use short words/);
const history=await actions.listReplyRuleHistory("brand");
assert.equal(history.entries.length,2);
assert.equal((await actions.restoreReplyRuleVersion("brand",1,history.entries[1].id)).success,false);
assert.ok((await actions.restoreReplyRuleVersion("brand",2,history.entries[1].id)).success);
await db.$disconnect();
assert.equal(await capture(),before);
assert.doesNotMatch(await capture("other-chat","second"),/Use short words|Celsius/);
assert.deepEqual(await readReplyRules("brand"),{...stored,version:3});
assert.equal(await db.settingsAuditLog.count(),3);
assert.equal(await db.agentFeedback.count(),2);
assert.equal((await actions.listReplyProposals("brand")).approved,1);
await db.$executeRawUnsafe("UPDATE \"Contact\" SET \"assignedUserId\" = NULL");
await assert.rejects(get(...args));
assert.equal((await set(...args,"No longer allowed",null)).success,false);
console.log("PostgreSQL preference and proposal tests passed, including contact isolation, rehearsal, approval, restored draft prompts and reassignment");
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>db.$disconnect());
'
