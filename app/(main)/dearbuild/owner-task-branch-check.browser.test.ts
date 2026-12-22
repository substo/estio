import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Recover the exact branch after two unavailable reads without another push",
  {skip: !bin}, t => phoneRelease(t, bin!, "branch-recovered"));
