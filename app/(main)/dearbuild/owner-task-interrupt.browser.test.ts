import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Stop a running plan from the phone exactly once despite a lost T3 reply",
  {skip: !bin}, t => phoneRelease(t, bin!, "interrupt"));
