import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("A phone owner repeats verification on the same commit, then reviews push and deployment separately",
  {skip: !bin}, t => phoneRelease(t, bin!, "verify-again"));
