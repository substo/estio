import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("A verifier setup failure lets the owner request only the approved checks and stops before push",
  {skip: !bin}, t => phoneRelease(t, bin!, "verify-setup"));
