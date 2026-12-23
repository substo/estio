import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Review changes both models for one task without replanning or changing the approved steps",
  {skip: !bin}, t => phoneRelease(t, bin!, "select-models"));
