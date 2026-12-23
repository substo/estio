import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { brief, previewProject, type CheckSession } from "./onboard";
import type { Session } from "./console";

const pages=z.array(z.object({name:z.string(),route:z.string()}).strict()).max(500);
type Stored={generation:string;membership:string;repository:string;origin:string|null;
  revision:string;brief:unknown;pages:unknown};
type Review={project:string;generation:string;membership:string;source:Session["sources"][number];
  previous:string;before:z.infer<typeof pages>;draft:ReturnType<typeof previewProject>};

function requireMap(ok:unknown):asserts ok {
  if(!ok) throw Error("Review the current project pages");
}

// Only a server-held proposal can enter the write path. Both paths use the
// same project lock as device reads, feature edits and access changes.
export async function reviewPageMap(db:PrismaClient,session:Session,project:string,generation:string,
  check:CheckSession,approved?:{review:Review;expires:number}) {
  return db.$transaction(async tx=>{
    await check(tx);
    const [stored]=await tx.$queryRaw<Stored[]>`
      SELECT p.generation,p.repository,p.revision,p.pages,p.brief,m."reviewVersion" AS membership,
        (SELECT origin FROM "BuildOrigin" WHERE "projectId"=p.project) AS origin
      FROM build_connection.profile p JOIN "BuildProjectMember" m ON m."projectId"=p.project
      WHERE p.project=${project} AND p.generation=${generation}::uuid
        AND m."userId"=${session.user} AND m."revokedAt" IS NULL AND m.role='OWNER'
      FOR UPDATE OF p FOR SHARE OF m`;
    requireMap(stored);
    const source=session.sources.find(s=>s.repository===stored.repository);
    requireMap(source && source.revision!==stored.revision && source.origin===(stored.origin??undefined));
    const {checkout,...identity}=source;
    const draft=previewProject(checkout,{...identity,brief:brief.parse(stored.brief)});
    const before=pages.parse(stored.pages);
    const review={project,generation,membership:stored.membership,source,previous:stored.revision,before,draft};
    const oldRoutes=new Set(before.map(p=>p.route));
    // A conflicting route is still present. Do not tell the owner to detach
    // features from it while the repository needs a route correction.
    const newRoutes=new Set([...draft.pages.map(p=>p.route),...draft.gaps]);
    const added=draft.pages.filter(p=>!oldRoutes.has(p.route)).map(p=>p.route);
    const removed=before.filter(p=>!newRoutes.has(p.route)).map(p=>p.route);
    const linked=await tx.$queryRaw<{id:string;name:string;purpose:string;route:string}[]>`
      SELECT id,name,purpose,route FROM (SELECT DISTINCT ON (id) id,name,purpose,route FROM build_connection.feature
        WHERE project=${project} ORDER BY id,version DESC) f
      WHERE route IS NOT NULL AND route<>ALL(${[...newRoutes]}::text[]) ORDER BY route,name,purpose,id`;
    if(approved) {
      requireMap(!linked.length && !draft.gaps.length && isDeepStrictEqual(review,approved.review));
      await tx.$executeRaw`INSERT INTO build_connection.page_history(project,generation,revision,pages,replaced_by,actor)
        SELECT project,generation,revision,pages,${draft.revision},${session.user} FROM build_connection.profile
        WHERE project=${project}`;
      requireMap(await tx.$executeRaw`UPDATE build_connection.profile
        SET pages=${JSON.stringify(draft.pages)}::jsonb,revision=${draft.revision},generation=gen_random_uuid()
        WHERE project=${project} AND generation=${generation}::uuid`===1);
      await tx.$executeRaw`INSERT INTO build_connection.audit(project,actor,action,subject)
        VALUES (${project},${session.user},'update-pages',${draft.revision})`;
    }
    await check(tx);
    requireMap(!approved || Date.now()<approved.expires);
    return {review,changes:{name:draft.brief.name,repository:draft.repository,previous:stored.revision,
      revision:draft.revision,added,removed,linked,gaps:draft.gaps,issues:draft.issues,total:draft.pages.length,coverage:draft.coverage}};
  });
}
