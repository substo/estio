import { createHash } from "node:crypto";
import { PrismaClient, type Prisma } from "@prisma/client";
import { z } from "zod";
import { projectConsole } from "./console";
import { repository,revision } from "./onboard";
import { expireProjectData } from "./connector";

const directory = z.object({
  user:z.string().min(1), version:z.string().uuid(),
  sources:z.array(z.object({repository,revision,checkout:z.string().startsWith("/"),origin:z.string().optional()}).strict()).max(200),
  reviewers:z.array(z.object({id:z.string(),name:z.string()}).strict()).max(500),
}).strict();

type Role = "console" | "connector";

// No DATABASE_URL fallback. Only a separate local PostgreSQL socket and the
// matching restricted role can open the private project service.
export async function connectProjects(role:Role,socket:string,port=5432) {
  if (!/^\/[A-Za-z0-9._/-]+$/.test(socket) || !Number.isInteger(port) || port<1 || port>65535) throw Error("Invalid socket");
  const user="dearbuild_"+role;
  const db=new PrismaClient({datasourceUrl:"postgresql://"+user+"@localhost:"+port+
    "/dearbuild_projects?host="+encodeURIComponent(socket)+"&connection_limit=3"});
  try {
    const [row]=await db.$queryRaw<{ok:boolean}[]>`
      SELECT current_database()='dearbuild_projects' AND inet_server_addr() IS NULL
        AND session_user=${user} AND current_user=session_user AND NOT
        (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolbypassrls OR r.rolinherit OR r.rolreplication)
        AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
        AND NOT has_schema_privilege('public','CREATE')
        AND NOT has_schema_privilege('build_connection','CREATE')
        AND NOT has_database_privilege(current_database(),'CREATE')
        AND to_regclass('public."User"') IS NULL AND to_regclass('public."BuildJob"') IS NULL
        AND to_regclass('build_connection.profile') IS NOT NULL
        AND to_regclass('build_connection.page_history') IS NOT NULL
        AND has_column_privilege('build_connection.profile','pages','UPDATE')=(session_user='dearbuild_console')
        AND has_column_privilege('build_connection.profile','revision','UPDATE')=(session_user='dearbuild_console')
        AND has_table_privilege('build_connection.page_history','SELECT')=(session_user='dearbuild_console')
        AND has_table_privilege('build_connection.page_history','INSERT')=(session_user='dearbuild_console')
        AND NOT has_table_privilege('build_connection.page_history','UPDATE,DELETE,TRUNCATE')
        AND has_schema_privilege('build_directory','USAGE')=(session_user='dearbuild_console')
        AS ok FROM pg_catalog.pg_roles r WHERE rolname=current_user`;
    if (!row?.ok) throw Error();
    return db;
  } catch {
    await db.$disconnect();
    throw Error("Isolated project database unavailable");
  }
}

export function directorySession(db:PrismaClient,credential:string) {
  if(!/^[a-f0-9]{64}$/.test(credential)) throw Error("Missing console session");
  const digest=createHash("sha256").update(credential).digest("hex");
  return async (tx?:Prisma.TransactionClient)=>{
    const [row]=await (tx??db).$queryRaw<{session:unknown}[]>`SELECT build_directory.resolve(${digest}) AS session`;
    const parsed=directory.safeParse(row?.session);
    if(!parsed.success) throw Error("Project access changed");
    return parsed.data;
  };
}

export async function authenticatedConsole(db:PrismaClient,credential:string) {
  return projectConsole(db,directorySession(db,credential));
}

// A local operator can schedule this with the console login. No credentials,
// repository contents or user reports are returned to the scheduler.
export async function sweepProjects(db:PrismaClient) {
  const rows=await db.$queryRaw<{project:string}[]>`SELECT project FROM build_connection.profile ORDER BY project`;
  let redacted=0;
  for (const {project} of rows) redacted+=await expireProjectData(db,project);
  return {projects:rows.length,redacted};
}
