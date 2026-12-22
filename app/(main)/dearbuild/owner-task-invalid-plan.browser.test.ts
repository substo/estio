import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("A malformed autonomous plan stays in DearBuild for a manual retry and fresh approval",
  {skip: !bin}, t => phoneRelease(t, bin!, "unusable-plan"));
