import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {homedir} from "node:os";
import {dirname,join} from "node:path";
import {realpathSync} from "node:fs";
import {z} from "zod";
import {releaseCandidate,type ReleaseCandidate} from "../../lib/build/work-release";

const keeper="mcp:launch:3ffcca319ad63dc27842ad1037aad6e711b4965e815477c0904d46f94c56e005";
const response=z.object({report:releaseCandidate,wake:z.string().regex(/^[a-f0-9]{32}$/).optional()}).strict();
const helper=join(homedir(),".agents/skills/ship/scripts/dearbuild_ship_queue.py");
async function run(cwd:string,args:string[]) {
  // Isolate Git and Python from web credentials and the task's modules.
  const result=await promisify(execFile)("/usr/bin/python3",["-I","-B",helper,...args],{
    cwd,timeout:30000,maxBuffer:16384,env:{NODE_ENV:"production",HOME:homedir(),PATH:"/usr/bin:/bin:/opt/homebrew/bin",
      SSH_AUTH_SOCK:process.env.SSH_AUTH_SOCK,GIT_TERMINAL_PROMPT:"0",GIT_OPTIONAL_LOCKS:"0",
      GIT_SSH_COMMAND:"/usr/bin/ssh -o BatchMode=yes -o ControlPath=none -o ConnectTimeout=8"},
  });
  return JSON.parse(result.stdout);
}
type Call=(name:string,args:Record<string,unknown>)=>Promise<unknown>;
export type WorkRelease=(target:{id:string;checkout:string;branch:string;native:boolean},call:Call,
  approval?:{sync:string;candidate:ReleaseCandidate})=>Promise<ReleaseCandidate>;

export const workRelease:WorkRelease=async({id,checkout,branch,native},call,approval)=>{
  if(id===keeper || dirname(checkout)!==join(homedir(),".t3/worktrees/Estio") ||
    realpathSync(checkout)!==checkout || !/^[a-zA-Z0-9][a-zA-Z0-9_.\/-]{0,159}$/.test(branch)) throw Error("Invalid task");
  const args=["panel","--requester",id,"--branch",branch];
  if(native) args.push("--native");
  if(approval) args.push("--approval",approval.sync,"--binding",approval.candidate.binding);
  const {report,wake}=response.parse(await run(checkout,args));
  if(report.branch!==branch || (approval && (approval.candidate.head!==report.head || !report.job))) throw Error("Changed task");
  if(wake && approval) {
    // A lost acknowledgement leaves a durable unconfirmed wake. Never resend from the relay.
    try {
      z.object({threadId:z.literal(keeper),delivery:z.enum(["started","queued"])}).parse(await call("t3_thread_send",{
        threadId:keeper,mode:"queue",clientRequestId:wake,
        message:"Estio release queue wake "+wake+" — follow ~/.agents/skills/ship/RELEASE-QUEUE.md from the canonical checkout through acceptance, replies and next. Verify the approved DearBuild Work receipt.",
      }));
      await run(checkout,["notified","--wake",wake]);
    } catch { /* The queue still owns the request. */ }
  }
  return report;
};
