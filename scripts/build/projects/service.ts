import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { connectProjects, sweepProjects } from "./host";
import { listenProjects } from "./listener";
import { projectMcp } from "./transport";

async function login() {
  const path=process.env.DEARBUILD_PROJECT_LOGIN_FILE;
  if (!path?.startsWith("/")) throw Error();
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const info=await file.stat();
    if (!info.isFile() || info.uid!==process.getuid?.() || info.nlink!==1 || (info.mode & 0o077)!==0 ||
        info.size<64 || info.size>65) throw Error();
    const text=await file.readFile("utf8");
    if (!/^[a-f0-9]{64}\n?$/.test(text)) throw Error();
    return text.trim();
  } finally { await file.close(); }
}

function stopSignal() {
  return new Promise<void>(resolve=>{
    process.once("SIGTERM",()=>resolve());
    process.once("SIGINT",()=>resolve());
  });
}

async function main() {
  const mode=process.argv[2];
  const socket=process.env.DEARBUILD_PROJECT_SOCKET;
  if (process.argv.length!==3 || !socket || !["console","sweep","http","socket","mcp"].includes(mode)) throw Error();
  const db=await connectProjects(mode==="http"||mode==="socket"||mode==="mcp"?"connector":"console",
    socket,Number(process.env.DEARBUILD_PROJECT_PORT??5432));
  try {
    if(mode==="sweep") {
      console.log(JSON.stringify(await sweepProjects(db)));
    } else if(mode==="console") {
      const {desktopConsole}=await import("./desktop");
      const credential=await login();
      const {configuredReaders}=await import("./reader");
      const readers=await configuredReaders(process.env).catch(error=>{
        console.error("Check the private reader directories. Use one reader setting and distinct keys and repositories.");
        throw error;
      });
      const config=process.env.DEARBUILD_PROJECT_QUESTION_FILE;
      const connection=config ? await (await import("./console-channel")).openQuestionConsole(config).catch(()=>undefined) : undefined;
      if(config && !connection?.channel) console.warn("Codex is unavailable. Opening the project console without questions.");
      try {
        const window=await desktopConsole(db,credential,{readers,channel:connection?.channel,history:connection?.history});
        await Promise.race([window.closed,stopSignal()]);
        await window.close();
      } finally {connection?.close();}
    } else if(mode==="http"||mode==="socket") {
      const port=Number(process.env.DEARBUILD_CONNECTOR_PORT??0);
      if(!Number.isInteger(port) || port<0 || port>65535) throw Error();
      const listener=await listenProjects(db,mode==="socket"?process.env.DEARBUILD_DEVICE_SOCKET??"":port);
      console.error("Private project connector",listener.url);
      await stopSignal();
      await listener.close();
    } else {
      const api=projectMcp(db);
      const closed=new Promise<void>(resolve=>{api.server.onclose=()=>resolve();});
      await api.connect(new StdioServerTransport());
      await Promise.race([closed,stopSignal()]);
      await api.close();
    }
  } finally { await db.$disconnect(); }
}

main().catch(()=>{
  console.error("Private DearBuild service unavailable. Check the mode, socket, separate database and session.");
  process.exitCode=1;
});
