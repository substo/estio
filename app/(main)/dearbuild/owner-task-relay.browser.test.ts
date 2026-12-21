import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Phone approval keeps one relay thread through publication and rollback, with separate push and release consent",
  {skip: !bin}, t => phoneRelease(t, bin!, "review"));
