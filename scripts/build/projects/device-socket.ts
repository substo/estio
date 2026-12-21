import { lstat, realpath } from "node:fs/promises";
import { dirname } from "node:path";

export async function trustedSocket(path:string,uid:number) {
  const parent=dirname(path);
  const info=await lstat(parent);
  if (!/^\/[A-Za-z0-9._/-]+\/connector\.sock$/.test(path) || path.length>98 ||
      await realpath(parent)!==parent || info.uid!==uid || !info.isDirectory() || (info.mode & 0o027)!==0) throw Error();
}
