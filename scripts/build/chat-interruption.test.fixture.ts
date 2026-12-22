import { fork } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { runChatPoll } from "./owner-chat-bridge";
import type { RelayRequest } from "../../lib/build/owner-chat-protocol";

type Args = Parameters<typeof runChatPoll>;
type Work = {config: Args[0]; key: string};
type Packet = {tool: string; args: Record<string,unknown>} | {request: RelayRequest; access?: Parameters<Args[2]>[1]};

// The parent owns a disposable database and a fake T3 service. The relay
// process has no access to live configuration. Kill only this child once
// the provider acknowledged the send and the relay began its first wait.
export async function interruptPoll(config: Args[0], call: Args[1], relay: Args[2], key:string) {
  const child = fork(resolve("scripts/build/chat-interruption.test.fixture.ts"), ["--fixture"], {
    execArgv: ["--import","tsx"], env: {PATH:process.env.PATH,HOME:config.directory,
      GIT_ALLOW_PROTOCOL:"",NODE_ENV:"test"},timeout:20_000,
  });
  let interrupted = false;
  let failure:unknown;
  const exited=once(child,"exit");
  child.on("message",async (packet:Packet)=>{
    try {
      if ("tool" in packet && packet.tool==="t3_thread_wait") {
        interrupted=true;
        child.kill("SIGKILL");
        return;
      }
      const result = "tool" in packet ? await call(packet.tool,packet.args) : await relay(packet.request,packet.access);
      child.send({result});
    } catch (error) {
      failure=error;
      child.kill();
    }
  });
  child.send({config,key});
  const [,signal]=await exited;
  if(failure) throw failure;
  assert.equal(signal,"SIGKILL");
  assert.ok(interrupted);
}

if (process.argv[2]==="--fixture" && process.send) {
  const invoke=(packet: Packet) => new Promise<unknown>(resolve=>{
    process.once("message", (reply:{result:unknown})=>resolve(reply.result));
    process.send!(packet);
  });
  process.once("message",async ({config,key}:Work)=>{
    await runChatPoll(config,(tool,args)=>invoke({tool,args}),(request,access)=>invoke({request,access}),key);
    process.disconnect?.();
  });
}
