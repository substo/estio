import test from "node:test";
import { phoneRelease } from "./owner-task-relay.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("An expired verification cannot answer a question, renew its heartbeat or advance work",
  {skip: !bin}, t => phoneRelease(t, bin!, "late-waiting"));
