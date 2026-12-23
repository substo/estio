import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("A Mac can recover a completed verification after the heartbeat expires before the first wait",
  {skip: !bin}, t => phoneRelease(t, bin!, "late-read"));
