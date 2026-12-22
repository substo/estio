import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Stopping verification blocks the authorized automatic push across relay restart",
  {skip: !bin}, t => phoneRelease(t, bin!, "stop-verify"));
