import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("A lost deployment reply keeps delivery uncertain while the phone verifies publication and rollback",
  {skip: !bin}, t => phoneRelease(t, bin!, "lost-reply"));
