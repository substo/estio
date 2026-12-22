import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Stop immediately on a different commit after an unavailable branch read",
  {skip: !bin}, t => phoneRelease(t, bin!, "branch-mismatch"));
