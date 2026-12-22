import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("A separate publication after approval stops the Mac before the deployment prompt",
  {skip: !bin}, t => phoneRelease(t, bin!, "queued-publication"));
