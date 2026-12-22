import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Stop after three unavailable branch reads and show independent publication and rollback without repeating the push",
  {skip: !bin}, t => phoneRelease(t, bin!, "branch-outage"));
