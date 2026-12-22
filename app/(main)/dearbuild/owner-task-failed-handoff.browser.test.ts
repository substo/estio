import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("A failed release handoff stays failed through independent publication and rollback",
  {skip: !bin}, t => phoneRelease(t, bin!, "failed-handoff"));
