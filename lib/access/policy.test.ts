import { test } from "node:test";
import assert from "node:assert/strict";
import { admit, actions, modes, states } from "./policy";
test("only open admits strangers; team and approval are distinct", () => {
  for (const mode of modes) {
    assert.equal(admit(mode, undefined, false, false), mode === "open");
    assert.equal(admit(mode, undefined, true, false), mode !== "closed");
    for (const state of states) {
      assert.equal(admit(mode, state, true, false), false);
      assert.equal(
        admit(mode, state, false, true),
        mode !== "closed" && state === "invited",
      );
    }
  }
});
test("restoration requires an existing account; blocked addresses need explicit reopening", () => {
  for (const state of states)
    assert.equal(
      actions(state).includes("restored"),
      ["suspended", "revoked"].includes(state),
    );
  assert.deepEqual(actions("blocked"), ["pending", "note"]);
});
