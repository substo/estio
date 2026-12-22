import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Stop never interrupts a different active T3 run",
  {skip: !bin}, t => phoneRelease(t, bin!, "swapped-stop"));
