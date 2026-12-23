import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Revocation between a reopen claim and the last check prevents reopening the thread",
  {skip: !bin}, t => phoneRelease(t, bin!, "reopen-revoked"));
