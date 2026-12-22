import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("A plan completed before the Mac saw Stop does not start edits",
  {skip: !bin}, t => phoneRelease(t, bin!, "late-stop"));
