import assert from "node:assert/strict";
import { test } from "node:test";
import { isCascadeActive, type CascadeChain, type CascadeStatus } from "./knowledge-cascades-policy";

test("the cascade polls only while its next undecided step can make progress", () => {
  const chain = (...statuses: CascadeStatus[]) => ({ steps: statuses.map(status => ({ status })) }) as CascadeChain;
  assert.equal(isCascadeActive(chain("queued", "waiting", "waiting")), true);
  assert.equal(isCascadeActive(chain("applied", "queued", "waiting")), true);
  assert.equal(isCascadeActive(chain("applied", "review", "waiting")), false);
  assert.equal(isCascadeActive(chain("failed", "waiting", "waiting")), false);
  assert.equal(isCascadeActive(chain("applied", "unchanged", "unchanged")), false);
});
