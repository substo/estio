import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Phone corrections and failed checks keep one relay thread and require a fresh approval before edits",
  {skip: !bin}, t => phoneRelease(t, bin!, "recovery"));
