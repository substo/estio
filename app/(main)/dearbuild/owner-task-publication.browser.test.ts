import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("A separate publication stops a stale deployment request, including after rollback",
  {skip: !bin}, t => phoneRelease(t, bin!, "external"));
