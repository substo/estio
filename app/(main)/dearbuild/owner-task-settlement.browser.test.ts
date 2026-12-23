import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Phone closure protects a pinned reviewer, then settles both threads once after an explicit retry",
  {skip: !bin}, t => phoneRelease(t, bin!, "review-settlement"));
