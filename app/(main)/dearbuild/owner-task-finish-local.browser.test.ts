import test from "node:test";
import { finishTask } from "./owner-task-finish.test.fixture";

const bin = process.env.DEARBUILD_TEST_PG_BIN;
test("Finish locally preserves the checked commit and rules out a later push from a stale tab",
  {skip:!bin}, t=>finishTask(t,bin!,false));
