import { test } from "node:test";
import { checkFiledContext } from "./filed-feature-context.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;

test("an owner can read an older request across three filing pages without submitting a correction",
  { skip: !bin, timeout: 60000 }, t => checkFiledContext(t, bin!, true));
