import { taskMode } from "./chat-access";
import { closeSync, constants, fstatSync, openSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { chatAssignment } from "../../lib/build/owner-chat-protocol";
import { inquiryRef } from "../../lib/build/chat-inquiry";
import { revision } from "../../lib/build/chat-task";
import { privateRecord } from "./chat-receipt";

const id = z.string().min(1).max(500).regex(/^[^\s\x00-\x1f]+$/);
const identity = z.tuple([z.string(),z.string()]);
export const maxBranchRechecks = 2;
const active = z.object({
  task: chatAssignment, runtimeMode: taskMode.optional(),
  start: z.object({
    root:z.string(),checkout:z.string(),projectId:id,branch:z.string(),head:revision,
    rootIdentity:identity,treeIdentity:identity,git:identity
  }).strict(),
  thread:id,run:id,count:z.number().int().positive(),
  deadline:z.number().int().positive(), children:z.array(id).max(2000).nullable(),
  attempted:z.array(inquiryRef).max(256),
  // Only an authenticated T3 start can complete the original turn reservation.
  recordingStart:z.literal(true).optional(),
  completedOnly:z.literal(true).optional(),
  branchReadFailures:z.number().int().min(1).max(maxBranchRechecks).optional(),
  // Record the attempt before calling T3. Only a terminal wait can advance it.
  interrupt:z.enum(["attempted","observed"]).optional(),
}).strict().refine(value => !value.recordingStart ||
  (!value.interrupt && !value.attempted.length && !value.branchReadFailures));
export type ActiveChat = z.infer<typeof active>;

// This file never contains a prompt, remote answer, or provider response
// body. It can only describe a send which T3 returned as started.
export function activeChat(directory:string,project:string,secret:string) {
  const record=privateRecord(path.join(directory,"active-chat.json"),project,secret,"DearBuild active chat v1");
  return {
    save(value:ActiveChat) {
      const data=active.parse(value);
      if (Buffer.byteLength(JSON.stringify(data))>290_000) throw Error("Oversized active task");
      record.save(data);
    },
    read() {
      const data=record.read();
      return data===undefined ? undefined : active.parse(data);
    },
    clear:record.clear,
  };
}

// A second --once invocation must not observe the same in-flight task or
// replace its receipts. SQLite holds an OS lock across awaits. No tables,
// task data or PID files. A process exit releases the lock, including SIGKILL.
export async function exclusivePoll<T>(directory:string,poll:()=>Promise<T>) {
  const file=path.join(directory,"chat-lock.sqlite");
  const fd=openSync(file,constants.O_CREAT|constants.O_RDWR|constants.O_NOFOLLOW|constants.O_NONBLOCK,0o600);
  try {
    const stat=fstatSync(fd);
    if (!stat.isFile() || stat.nlink!==1 || stat.mode & 0o077 || stat.uid!==process.getuid?.())
      throw Error("Unsafe relay lock");
  } finally { closeSync(fd); }
  const lock=new DatabaseSync(file);
  try {
    lock.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE");
    return await poll();
  } finally { lock.close(); }
}
