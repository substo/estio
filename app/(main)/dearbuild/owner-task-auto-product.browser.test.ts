import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Autonomous phone task keeps the product choice through push, waits for release approval and settles after publication",
  {skip: !bin}, t => phoneRelease(t, bin!, "auto-product"));
