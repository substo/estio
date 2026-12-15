import type { Prisma } from "@prisma/client";
import { chooseDesignSystem, designSystemCommand } from "./design-system";

/** Records the project's design system inside the Build lock (callers wrap it in `mutate`). */
export async function recordDesignSystem(tx: Prisma.TransactionClient, raw: unknown, by: string) {
  const input = designSystemCommand.parse(raw);
  const control = await tx.buildControl.findUniqueOrThrow({ where: { id: "build" } });
  const worker = chooseDesignSystem((control.worker ?? {}) as object, input.id, by);
  await tx.buildControl.update({ where: { id: "build" }, data: { worker: worker as Prisma.InputJsonValue } });
  return { designSystem: input.id };
}
