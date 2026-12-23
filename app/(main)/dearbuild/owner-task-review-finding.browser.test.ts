import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("A fresh review finding blocks the earlier pass in Work and refuses both stale and current push attempts",
  {skip:!bin}, t => phoneRelease(t,bin!,"review-finding"));
