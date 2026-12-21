import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { firstQuestionLedger, provisionFirstQuestionLedger } from "../../scripts/build/first-question-ledger";

export function privateLedger(t: TestContext) {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "first-question-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const generation = provisionFirstQuestionLedger(directory);
  return { generation, ledger: firstQuestionLedger(directory), directory };
}
