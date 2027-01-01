import { z } from "zod";

export const deploymentHeader = "x-dearbuild-deployments-v1";
const revision = z.string().regex(/^[0-9a-f]{10}$/);
const number = z.number().int().safe().nonnegative();
export const deploymentSnapshot = z.object({
  version: number,
  observed: number,
  waiting: number,
  unconfirmed: z.boolean(),
  rows: z.array(z.object({
    id: number.positive(),
    area: z.enum(["DearBuild","Studio","Estio","Substo","Infrastructure"]),
    sha: revision,
    state: z.enum(["queued","claimed","deploying","verifying","held","accepted","blocked","failed"]),
    revision: revision.nullable(),
  }).strict()).max(12),
}).strict();

export type DeploymentSnapshot = z.infer<typeof deploymentSnapshot>;
