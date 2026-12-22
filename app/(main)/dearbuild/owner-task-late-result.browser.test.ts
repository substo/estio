import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("A phone recovers completed verification after sleep without an automatic push or a second model call",
  {skip: !bin}, t => phoneRelease(t, bin!, "late-result"));
