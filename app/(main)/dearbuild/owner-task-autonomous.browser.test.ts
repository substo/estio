import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Autonomous phone task runs through the authorized push and waits for separate release approval",
  {skip: !bin}, t => phoneRelease(t, bin!, "auto"));
