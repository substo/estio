import "server-only";
import { getDearBuildAdminContext } from "./access";
import { ownerMode } from "./project-access";
import db from "../db";

export async function libraryDraftOwner(studioUser:string) {
  if(ownerMode()!=="lookup" || process.env.DEARBUILD_OWNER_CHAT_ENABLED!=="1" ||
    process.env.DEARBUILD_CHAT_TASKS_ENABLED!=="1") return false;
  const actor=await getDearBuildAdminContext();
  if(!actor || actor.clerkUserId!==studioUser) return false;
  const member=await db.buildProjectMember.findFirst({
    where:{projectId:"estio-pilot",userId:actor.internalUserId,role:"OWNER",revokedAt:null},select:{role:true}
  });
  return !!member;
}
