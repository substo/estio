import type {TestContext} from "node:test";
import assert from "node:assert/strict";
import {taskWorkspace,trackingTables} from "./owner-task.test.fixture";
import {rootHeader} from "@/lib/build/thread-identity";
import {rootSettlementHeader,syncHeader} from "@/lib/build/thread-sync";
import {workReleaseHeader} from "@/lib/build/work-release";
import {taskAccessHeader} from "@/lib/build/owner-chat-api";
const bin=process.env.DEARBUILD_TEST_PG_BIN;
export async function fixture(t:TestContext){
  const workspace=await taskWorkspace(t,bin!);
  const {request,poll,sql,secret}=workspace;
  trackingTables(sql);
  sql("-f","prisma/migrations/20270101140000_dearbuild_work_releases/migration.sql");
  const mac=await import("../../api/build/chat-relay/route");
  const owner=await import("../../api/build/owner-chat/route");
  const worker=async(input:object=poll,capable=true)=>{
    const response=await mac.POST(new Request("https://estio.co/api/build/chat-relay",{method:"POST",
      headers:{host:"estio.co",authorization:"Bearer "+secret,"content-type":"application/json",
        [rootHeader]:"v1",[rootSettlementHeader]:"v2",[syncHeader]:"v1",
        ...(capable?{[workReleaseHeader]:"v1"}:{}),...(input===poll?{[taskAccessHeader]:"full-access"}:{})},body:JSON.stringify(input)}));
    assert.equal(response.status,200);return response.json();
  };
  const submit=(command:object)=>owner.POST(request({url:"https://estio.co/api/build/owner-chat",
    headers:{"sec-fetch-site":"same-origin","x-forwarded-host":"estio.co","x-forwarded-proto":"https",
      "x-forwarded-port":"443","x-studio-tenant":null,cookie:"__session=fixture",[rootHeader]:"v2",[workReleaseHeader]:"v1"},
    body:JSON.stringify({action:"threads",command})}));
  const read=async()=>await (await submit({kind:"read"})).json();
  return {...workspace,worker,submit,read};
}
