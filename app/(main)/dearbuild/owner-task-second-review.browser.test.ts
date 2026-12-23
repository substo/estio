import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("A phone owner requests a fresh review of the verified commit before a separate push",
  {skip:!bin}, t => phoneRelease(t,bin!,"second-review"));
