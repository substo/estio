import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("An enrolled push settles once after a separately verified release without another send",
  {skip: !bin}, t => phoneRelease(t, bin!, "external-auto"));
