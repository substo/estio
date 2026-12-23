import test from "node:test";
import { finishTask } from "./owner-task-finish.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Finish after push preserves the branch receipt and rules out deployment from a stale tab",
  {skip:!bin}, t=>finishTask(t,bin!,true));
