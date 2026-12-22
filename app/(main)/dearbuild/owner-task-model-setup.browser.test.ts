import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("A lost model change acknowledgement allows a new plan in the same Full access chat without repeating an edit",
  {skip: !bin}, t => phoneRelease(t, bin!, "model-setup"));
