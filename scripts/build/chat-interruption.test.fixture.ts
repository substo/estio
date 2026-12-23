import { fork } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { once } from "node:events";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { runChatPoll } from "./owner-chat-bridge";
import type { RelayRequest } from "../../lib/build/owner-chat-protocol";

type Args = Parameters<typeof runChatPoll>;
type Stage = "wait" | "before-turn" | "after-turn";
type Work = {config: Args[0]; key: string; stage: Stage};
type Packet = {tool: string; args: Record<string,unknown>} | {request: RelayRequest; access?: Parameters<Args[2]>[1]};

// The parent owns a disposable database and a fake T3 service. The relay
// process has no access to live configuration. Stop only this child at the
// selected receipt boundary or when it begins the first wait.
export async function interruptPoll(config: Args[0], call: Args[1], relay: Args[2], key:string, stage:Stage="wait") {
  const child = fork(resolve("scripts/build/chat-interruption.test.fixture.ts"), ["--fixture"], {
    execArgv: ["--import","tsx"], env: {PATH:process.env.PATH,HOME:config.directory,
      GIT_ALLOW_PROTOCOL:"",NODE_ENV:"test"},timeout:20_000,
  });
  let interrupted = false;
  let failure:unknown;
  const exited=once(child,"exit");
  child.on("message",async (packet:Packet | {boundary:Stage})=>{
    try {
      if ("boundary" in packet || ("tool" in packet && packet.tool==="t3_thread_wait")) {
        assert.equal("boundary" in packet ? packet.boundary : "wait",stage);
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
  child.send({config,key,stage});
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
  process.once("message",async ({config,key,stage}:Work)=>{
    if (stage !== "wait") {
      const rename = fs.renameSync;
      fs.renameSync = (src,dest) => {
        if (typeof dest !== "string" || !dest.startsWith(config.directory+"/turn-")) return rename(src,dest);
        if (stage === "after-turn") rename(src,dest);
        process.send!({boundary:stage});
        // Freeze at this instruction until the parent terminates this fixture.
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10000);
        throw Error("Interruption fixture timed out");
      };
      syncBuiltinESMExports();
    }
    await runChatPoll(config,(tool,args)=>invoke({tool,args}),(request,access)=>invoke({request,access}),key);
    process.disconnect?.();
  });
}
