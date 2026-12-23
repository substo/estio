import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Autonomous stops when two edits cancel each other despite a successful T3 report",
  {skip: !bin}, t => phoneRelease(t, bin!, "reverted-edits"));
