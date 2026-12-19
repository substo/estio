/** JSON command on stdin. Use a private reporting environment, never tokens on the command line.
 * An external-work report (externalCommand), or {"action":"story","id":"<Build record id>","story":{...}} to set the
 * readable story of any Build record, or {"action":"design-system","id":"form"} to record the project's design system.
 * --database uses the configured DATABASE_URL authority for an operator registration before route deployment.
 */
import { projectForDatabaseOperator, validBuildCredential } from "../lib/build/project-access";
import { readFileSync } from "node:fs";
import { externalCommand, storyCommand } from "../lib/build/external";
import { designSystemCommand } from "../lib/build/design-system";
async function main() {
  const raw = JSON.parse(readFileSync(0, "utf8"));
  const input = raw?.action === "design-system" ? designSystemCommand.parse(raw) : raw?.action === "story" ? storyCommand.parse(raw) : externalCommand.parse(raw);
  if (process.argv.includes("--database")) {
    // Existing operator database authority; no queue approval/lease is manufactured.
    const { PrismaClient } = await import("@prisma/client");
    const { setStory, trackExternal } = await import("../lib/build/external");
    const { recordDesignSystem } = await import("../lib/build/design-system-store");
    const project = projectForDatabaseOperator();
    const db = new PrismaClient();
    try {
      const result = await db.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(741903211)`;
        if ("action" in input && input.action === "design-system") return recordDesignSystem(tx, project, input, "worker");
        return "action" in input ? setStory(tx, project, input.id, input.story, "worker") : trackExternal(tx, project, input);
      });
      console.log(JSON.stringify(result));
    } finally { await db.$disconnect(); }
    return;
  }
  const origin = new URL(process.env.BUILD_ORIGIN ?? "http://localhost:3000");
  const local = ["localhost", "127.0.0.1"].includes(origin.hostname) && ["http:", "https:"].includes(origin.protocol);
  if ((!local && origin.origin !== "https://estio.co") || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) throw new Error("Invalid Build origin");
  const secret = process.env.BUILD_EXTERNAL_SECRET;
  if (!validBuildCredential(secret)) throw new Error("Reporting credential required");
  const result = await fetch(new URL("/api/build/external", origin), { method: "POST", redirect: "error", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify(input), signal: AbortSignal.timeout(30000) });
  if (!result.ok) throw new Error(`Tracking HTTP ${result.status}`);
  console.log(JSON.stringify(await result.json()));
}
main().catch(() => { console.error("External tracking failed; check command, revision, credentials and database/endpoint availability. No execution was queued."); process.exitCode = 1; });
