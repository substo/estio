import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("The owner reopens an early settlement from the phone and separately requests verification",
  {skip: !bin}, t => phoneRelease(t, bin!, "early-settlement"));
