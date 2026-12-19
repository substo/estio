import type { Prisma } from "@prisma/client";
import { chooseDesignSystem, designSystemCommand, designSystemOf } from "./design-system";
import { controlKey, type BuildProjectContext } from "./project-access";

type ControlStore = Pick<Prisma.TransactionClient, "buildControl">;

export async function readDesignSystem(db: ControlStore, project: BuildProjectContext) {
  const control = await db.buildControl.findUnique({ where: controlKey(project), select: { worker: true } });
  return designSystemOf(control?.worker);
}

/** Records the project's design system inside the Build lock (callers wrap it in `mutate`). */
export async function recordDesignSystem(tx: Prisma.TransactionClient, project: BuildProjectContext, raw: unknown, by: string) {
  const where = controlKey(project);
  const input = designSystemCommand.parse(raw);
  const control = await tx.buildControl.findUniqueOrThrow({ where, select: { worker: true } });
  const worker = chooseDesignSystem((control.worker ?? {}) as object, input.id, by);
  await tx.buildControl.update({ where, data: { worker: worker as Prisma.InputJsonValue } });
  return { designSystem: input.id };
}
