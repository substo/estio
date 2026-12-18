import { grant, sendGmail } from "./gmail";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";

import { save } from "../../lib/platform-backups/state";
import { delivery } from "../../lib/platform-health/evidence";
import { read } from "../../lib/platform-health/state";
import { channel, signal } from "./heartbeat";
import { dispatch, initial, state, problems } from "./alerts";
import { online } from "./host";

async function watch() {
  const dir = homedir() + "/.config/estio/health-watcher";
  const config = dir + "/google.json";
  for (const path of [dir, config]) {
    const info = await stat(path);
    if (info.uid !== process.getuid?.() || info.mode & 0o077) throw Error();
  }
  const mail = await read(grant, config);
  if (!mail || process.env.HEALTH_WATCHER !== "approved") throw Error();
  const file = dir + "/state.json";
  const exists = await stat(file)
    .then(() => true)
    .catch((e) => {
      if (e.code !== "ENOENT") throw e;
      return false;
    });
  const last = exists ? await read(state, file) : initial;
  if (!last) throw Error();
  const [estio, substo] = await Promise.all([online("estio"), online("substo")]);
  let store,
    beat = null;
  try {
    store = channel();
    beat = signal.parse(await store.get("host.json"));
  } catch {
    /* Missing heartbeat alerts even when R2 fails. */
  }
  const now = Date.now();
  try {
    const result = await dispatch(
      last,
      problems(beat, estio, substo, now),
      now,
      process.argv[2] === "--test",
      (s) => save("state.json", s, dir),
      (kind, codes, id) => sendGmail(mail, kind, codes, id),
    );
    if (!store) throw Error();
    await store.put("watcher.json", delivery.parse(result));
    if (result.failed) throw Error();
  } finally {
    store?.close();
  }
}
watch().catch(() => {
  console.error("Independent health watcher needs attention");
  process.exitCode = 1;
});
