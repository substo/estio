// Explicit offline client acceptance. Only synthetic projects and a private
// simulator are reachable. No installed account, real model or tool writes.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { promisify } from "node:util";

const prefix = "mcp__dearbuild__dearbuild_read_";
const tools = [prefix+"context",prefix+"guidance"];

function answer(res:ServerResponse, index:number, tool?:{name:string;input:object}) {
  const block = tool ? {type:"tool_use",id:"toolu_fixture_"+index,name:tool.name,input:{}} :
    {type:"text",text:""};
  const delta = tool ? {type:"input_json_delta",partial_json:JSON.stringify(tool.input)} :
    {type:"text_delta",text:"Fixture complete."};
  res.writeHead(200, {"content-type":"text/event-stream"});
  const send = (type:string,data:object={})=>res.write("event: "+type+"\ndata: "+JSON.stringify({type,...data})+"\n\n");
  send("message_start",{message:{id:"msg_fixture_"+index,type:"message",role:"assistant",model:"claude-sonnet-4-5",
    content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:10,output_tokens:1}}});
  send("content_block_start",{index:0,content_block:block});
  send("content_block_delta",{index:0,delta});
  send("content_block_stop",{index:0});
  send("message_delta",{delta:{stop_reason:tool?"tool_use":"end_turn",stop_sequence:null},usage:{output_tokens:5}});
  send("message_stop");
  res.end();
}

export async function checkClaude(cli:string,root:string,feature:string,expected:"original"|"replacement"|"revoked",reader:"client"|"replacement"="client") {
  assert.ok(cli.startsWith("/") && process.platform==="darwin" && process.env.NODE_ENV==="test");
  const home=root+"/claude-"+randomUUID(), socket=root+"/connector.sock";
  mkdirSync(home,{mode:0o700});
  const steps=[{name:tools[0],input:{event:randomUUID()}},
    {name:tools[1],input:{event:randomUUID(),feature,version:1}}];
  if(expected==="revoked") steps.pop();
  let index=0, failure:unknown;
  const server=createServer(async (req,res)=>{
    if(req.method!=="POST" || req.url?.split("?")[0]!=="/v1/messages") {res.writeHead(404).end();return;}
    try {
      const chunks:Buffer[]=[];
      for await(const part of req) chunks.push(part);
      const body=JSON.parse(Buffer.concat(chunks).toString());
      assert.deepEqual(body.tools.map((tool:{name:string})=>tool.name).filter((name:string)=>name.startsWith("mcp__")).sort(),tools);
      assert.ok(index<=steps.length);
      if(index) {
        const result=body.messages.at(-1).content.find((b:{tool_use_id?:string})=>b.tool_use_id==="toolu_fixture_"+(index-1));
        assert.equal(result?.type,"tool_result");
        const text=JSON.stringify(result.content);
        assert.doesNotMatch(text,/PRIVATE_SOURCE_|Find shop|BEGIN PRIVATE|device\.pem/);
        if(expected==="revoked") {
          assert.match(text,/Result unavailable/);
          assert.doesNotMatch(text,/Find orders|archived orders|Audit search/);
        } else if(index===1) {
          assert.match(text,/Find orders/);
          assert.ok(text.includes(feature));
        } else if (expected==="replacement") {
          assert.match(text,/Include archived orders only with the archive filter/);
          assert.match(text,/Audit search/);
          assert.match(text,/Owner follow-up/);
          assert.doesNotMatch(text,/Keep archived orders out of search|Avoid stale results/);
        } else {
          assert.match(text,/Keep archived orders out of search/);
          assert.match(text,/Avoid stale results/);
        }
      }
      answer(res,index,steps[index]);
      index++;
    } catch(error) {
      failure=error;
      res.writeHead(400).end();
    }
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  try {
    const addr=server.address();
    assert.ok(addr && typeof addr==="object");
    const policy='(version 1)(allow default)(deny network*)(allow network-outbound (remote unix-socket (path "'+
      socket+'")) (remote tcp "localhost:'+addr.port+'"))';
    const config={mcpServers:{dearbuild:{command:process.execPath,
      args:["--import",pathToFileURL(require.resolve("tsx")).href,resolve("scripts/build/projects/device.ts"),"mcp"],
      env:{NODE_ENV:"test",DEARBUILD_DEVICE_DIR:root+"/"+reader,DEARBUILD_DEVICE_SOCKET:socket,
        DEARBUILD_CONNECTOR_UID:String(process.getuid!())}}}};
    try {
      await promisify(execFile)("/usr/bin/sandbox-exec",["-p",policy,realpathSync(cli),"--bare",
        "--strict-mcp-config","--mcp-config",JSON.stringify(config),"--tools","","--allowedTools",tools.join(","),
        "--permission-mode","dontAsk","--no-session-persistence","--max-turns","4","-p","Check project guidance."],
      {cwd:root+"/orders",timeout:25000,env:{NODE_ENV:"test",HOME:home,CLAUDE_CONFIG_DIR:home,TMPDIR:home,PATH:"/usr/bin:/bin",
        ANTHROPIC_BASE_URL:"http://127.0.0.1:"+addr.port,ANTHROPIC_API_KEY:"fixture",
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:"1",ENABLE_TOOL_SEARCH:"false",DISABLE_AUTOUPDATER:"1"}});
    } catch (error) {
      if(failure) throw failure;
      const result=error as {code?:number;stderr?:string;stdout?:string};
      throw Error("Isolated client stopped at read "+index+" ("+result.code+"): "+(result.stderr||result.stdout||"").slice(0,200));
    }
    if(failure) throw failure;
    assert.equal(index,steps.length+1);
  } finally {server.closeAllConnections();server.close();}
}
