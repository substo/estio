import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "@prisma/client";
import { localGit } from "../../../lib/build/worker-diagnostics";
import { label, pageRoute } from "../../../lib/build/experience";

const description = z.string().trim().min(1).max(400).regex(/^[^\x00-\x1f]+$/);
export const brief = z.object({
  name:description.max(80), audience:description, outcome:description, success:description
}).strict();
export const revision = z.string().regex(/^[0-9a-f]{40}$/);
export const repository = z.string().regex(/^github\.com\/[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9][a-z0-9_.-]{0,99}$/)
  .refine(value => !value.endsWith(".git") && value !== "github.com/substo/estio");
export const projectId = z.string().regex(/^project-[a-f0-9-]{36}$/);
const origin = z.string().max(240).regex(/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/)
  .refine(s => !/(^|\.)(estio\.co|substo\.com)$/.test(new URL(s).hostname));
const input = z.object({ brief, repository, revision, origin:origin.optional() }).strict();
export type Registration = z.infer<typeof input>;

export function verifyCheckout(checkout:string, planned:Pick<Registration,"repository"|"revision">) {
  const git = (...args:string[]) => localGit(checkout,"--no-replace-objects",...args);
  const remote = git("config","--get-all","remote.origin.url").trim();
  if (!/^(?:git@github\.com:|https:\/\/github\.com\/)[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(remote) ||
      remote !== git("remote","get-url","--all","origin").trim() ||
      remote.replace(/^git@github.com:/,"github.com/").replace(/^https:\/\//,"").toLowerCase().replace(/\.git$/,"") !== planned.repository ||
      git("rev-parse","--verify","HEAD^{commit}").trim() !== planned.revision)
    throw Error("Repository identity or revision changed");
}

// A caller with operator authority supplies the independently approved repository
// and commit. Do not fetch, execute repository code or import uncommitted content.
export function previewProject(checkout:string, value: Registration) {
  const planned = input.parse(value);
  const verify = () => verifyCheckout(checkout,planned);
  verify();
  const pages = new Map<string,string>();
  const ambiguous = new Set<string>();
  const tree = localGit(checkout,"--no-replace-objects","ls-tree","-rz",planned.revision);
  for (const row of tree.split("\0")) {
    const match = /^100(?:644|755) blob [0-9a-f]{40}\t((?:src\/)?app\/[a-zA-Z0-9_./()@\[\]-]{0,300})$/.exec(row);
    const route = match && pageRoute(match[1].replace(/^src\//,""));
    if (!route) continue;
    if (pages.has(route)) ambiguous.add(route);
    pages.set(route,label(route.split("/").at(-1) || "Home"));
    if (pages.size > 500) throw Error("Review a smaller inventory");
  }
  verify();
  return {...planned, pages:[...pages].filter(([route]) => !ambiguous.has(route)).map(([route,name])=>({route,name})),
    gaps:[...ambiguous]};
}

// The standalone console rechecks the signed-in directory under lock. The
// Estio-only database constraint is independent and remains in force.
export type CheckSession = (tx: Prisma.TransactionClient) => Promise<void>;
export async function registerProject(db:PrismaClient, owner:string, checkout:string, approved:ReturnType<typeof previewProject>, check?:CheckSession) {
  const {pages,gaps,...definition} = approved;
  const verified = previewProject(checkout,definition);
  if (gaps.length || JSON.stringify(verified.pages)!==JSON.stringify(pages)) throw Error("Review the project map");
  const project = "project-"+randomUUID();
  await db.$transaction(async tx => {
    await check?.(tx);
    await tx.$executeRaw`INSERT INTO "BuildProject" (id,name) VALUES (${project},${verified.brief.name})`;
    await tx.$executeRaw`INSERT INTO "BuildProjectMember" ("projectId","userId",role) VALUES (${project},${owner},'OWNER')`;
    await tx.$executeRaw`INSERT INTO "BuildRepository" (id,"projectId",identity) VALUES (${randomUUID()},${project},${verified.repository})`;
    await tx.$executeRaw`INSERT INTO "BuildEdition" ("projectId",key) VALUES (${project},'primary')`;
    if (verified.origin) await tx.$executeRaw`INSERT INTO "BuildOrigin" ("projectId","editionKey",environment,origin)
      VALUES (${project},'primary','production',${verified.origin})`;
    await tx.$executeRaw`INSERT INTO build_connection.profile (project,repository,brief,pages,revision)
      VALUES (${project},${verified.repository},${JSON.stringify(verified.brief)}::jsonb,${JSON.stringify(verified.pages)}::jsonb,${verified.revision})`;
    await tx.$executeRaw`INSERT INTO build_connection.audit (project,actor,action) VALUES (${project},${owner},'register')`;
    await check?.(tx);
  });
  return project;
}
