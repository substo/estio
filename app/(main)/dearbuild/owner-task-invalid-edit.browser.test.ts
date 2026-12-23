import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("An unreadable edit report holds a local commit until owner replanning and full verification",
  {skip: !bin}, t => phoneRelease(t, bin!, "unusable-edit"));
