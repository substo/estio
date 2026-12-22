import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("An unreadable verification stops automatic push and lets the owner replan in the same chat",
  {skip: !bin}, t => phoneRelease(t, bin!, "unusable-verification"));
