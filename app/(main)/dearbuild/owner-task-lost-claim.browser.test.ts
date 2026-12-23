import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("An expired reservation with a lost reply lets the phone owner replan without sending the original edit",
  {skip: !bin}, t => phoneRelease(t, bin!, "lost-claim"));
