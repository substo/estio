import { PrismaClient } from "@prisma/client";
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync,writeFileSync } from "node:fs";
import { buildTestDatabase } from "../../../lib/build/test-postgres";
import { connectProjects } from "./host";

export async function independentDatabase(t:TestContext,bin:string,upgrade?:{beforePageMap:string}) {
  const pilot=await buildTestDatabase(t,bin);
  const {pg,socket,dir}=pilot;
  assert.equal(pilot.sql("-Atc","SHOW listen_addresses").toString().trim(),"");
  const bootstrap="scripts/build/projects/isolated.sql";
  assert.throws(()=>pilot.sql("-f",bootstrap),/separate empty/);
  pilot.sql("-c","CREATE ROLE dearbuild_console LOGIN NOINHERIT; CREATE ROLE dearbuild_connector LOGIN NOINHERIT");
  pg("createdb",...socket,"dearbuild_projects");
  const sql=(...args:string[])=>pg("psql","-X",...socket,"-d","dearbuild_projects","-v","ON_ERROR_STOP=1",...args);
  if(upgrade) {
    const previous=dir+"/prior.sql";
    writeFileSync(previous,readFileSync(bootstrap,"utf8").replace("\\ir page-map.sql","")
      .replaceAll("\\ir ","\\i scripts/build/projects/"));
    sql("-f",previous);
    sql("-c",upgrade.beforePageMap);
    await assert.rejects(connectProjects("console",dir,55439));
    await assert.rejects(connectProjects("connector",dir,55439));
    sql("-1","-f","scripts/build/projects/page-map.sql");
  } else sql("-f",bootstrap);
  assert.throws(()=>sql("-f",bootstrap),/separate empty/);
  const db=await connectProjects("console",dir,55439);
  t.after(()=>db.$disconnect());
  const device=await connectProjects("connector",dir,55439);
  t.after(()=>device.$disconnect());
  await assert.rejects(device.$queryRaw`SELECT * FROM build_directory.login`,/permission denied/);
  await assert.rejects(device.$executeRaw`UPDATE build_connection.profile SET paused=false`,/permission denied/);
  await assert.rejects(db.$executeRaw`INSERT INTO build_connection.entry DEFAULT VALUES`,/permission denied/);
  const token=(user:string)=>{
    const value=randomBytes(32).toString("hex");
    const digest=createHash("sha256").update(value).digest("hex");
    sql("-c",`INSERT INTO build_directory.login(account,digest,expires)
      VALUES ('${user}','${digest}',clock_timestamp()+interval '10 minutes')`);
    return value;
  };
  const operator=new PrismaClient({datasourceUrl:pilot.url.replace("/postgres?", "/dearbuild_projects?")});
  t.after(()=>operator.$disconnect());
  return {pilot,db,device,operator,dir,sql,pg,socket,token};
}
