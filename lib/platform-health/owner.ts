import { createHash } from "node:crypto";
import { z } from "zod";
import { save } from "../platform-backups/state";
import { folder, read } from "./state";
export const consent = z.object({
  identity: z.string().regex(/^[0-9a-f]{64}$/),
  enabled: z.boolean(),
  test: z.number().nullable(),
});
export const preferences = () => read(consent, folder + "/owner.json");
export type Owner = { id: string; email: string; googleSyncEnabled: boolean };
export function identity(user: Owner) {
  return createHash("sha256")
    .update(JSON.stringify([user.id, user.email.toLowerCase()]))
    .digest("hex");
}
export function soleOwner(users: Owner[], actor?: string) {
  return users.length === 1 &&
    (!actor || users[0].id === actor) &&
    z.string().email().safeParse(users[0].email).success
    ? users[0]
    : null;
}
export async function configure(user: Owner, choice: "enable" | "disable" | "test") {
  const prior = await preferences();
  const key = identity(user);
  if (choice === "test" && (!prior?.enabled || key !== prior.identity)) return false;
  await save(
    "owner.json",
    { identity: key, enabled: choice !== "disable", test: choice === "test" ? Date.now() : null },
    folder,
  );
  return true;
}
