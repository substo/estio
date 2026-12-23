import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Owner revocation after disconnection prevents any T3 read",
  {skip: !bin}, t => phoneRelease(t, bin!, "late-revoked"));
