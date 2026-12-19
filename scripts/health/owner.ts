import type { Brief } from "./brief";
import { stat } from "node:fs/promises";
import { save } from "../../lib/platform-backups/state";
import { fresh, minute, type Issue } from "../../lib/platform-health/report";
import { preferences, identity, soleOwner } from "../../lib/platform-health/owner";
import { folder, read } from "../../lib/platform-health/state";
import { dispatch, initial, state } from "./alerts";
import { grant, sendGmail } from "./gmail";

export async function mailOwner(keys: Issue[], summary: () => Brief) {
  const approved = await preferences();
  if (!approved?.enabled || process.env.HEALTH_WATCHER === "approved") return;
  const file = folder + "/gmail.json";
  const exists = await stat(file)
    .then(() => true)
    .catch((e) => {
      if (e.code !== "ENOENT") throw e;
      return false;
    });
  const last = exists ? await read(state, file) : initial;
  if (!last) throw Error();
  const now = Date.now();
  const signature = keys.slice().sort().join(",");
  const test =
    approved.test !== null &&
    approved.test > last.lastTest &&
    fresh(approved.test, now, 10 * minute) &&
    signature === last.sent &&
    (!last.lastTest || now - last.lastTest >= 60 * minute);
  await dispatch(
    last,
    signature,
    now,
    test,
    (s) => save("gmail.json", s, folder),
    async (kind, codes, id) => {
      const db = (await import("../../lib/db")).default;
      try {
        const user = soleOwner(
          await db.user.findMany({
            where: { authRealm: "estio", platformRole: "PLATFORM_ADMIN" },
            take: 2,
            select: { id: true, email: true, googleSyncEnabled: true },
          }),
        );
        if (!user?.googleSyncEnabled || identity(user) !== approved.identity) throw Error();
        const { getGoogleTokens } = await import("../../lib/google/credentials");
        const { refreshToken } = await getGoogleTokens(user.id);
        const g = grant.parse({
          owner: user.email,
          refreshToken,
          clientId: process.env.GOOGLE_CLIENT_ID,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        });
        const latest = await preferences();
        if (!latest?.enabled || latest.identity !== approved.identity || (test && latest.test !== approved.test))
          throw Error();
        await sendGmail(g, kind, codes, id, fetch, { current: summary(), prior: last.sent });
      } finally {
        await db.$disconnect();
      }
    },
  );
}
