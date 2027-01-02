import { strict as assert } from "node:assert";
import test from "node:test";
import { recordingReadiness, type RecordingDevice } from "./recording-readiness";

const editor: RecordingDevice = {
  enabled:true, subscription:false, tools:{ready:true,recordings:1,reuse:1}, conditions:{},
};

test("a cold Mac with deferred provider discovery still reports its installed model", () => {
  const waiting = recordingReadiness([{...editor,tools:{...editor.tools,ready:false},
    conditions:{knowledgeResourceVersion:1,knowledgeBackgroundWait:"memory_pressure"}}]);
  assert.equal(waiting.installed,true);
  assert.equal(waiting.ready,false);
  assert.equal(waiting.canRestore,false);
  assert.match(waiting.message!,/free memory/);
  const resumed = recordingReadiness([editor]);
  assert.equal(resumed.canRestore,true);
  assert.equal(resumed.message,undefined);
});

test("a subscription profile and a disabled editor cannot authorize recorded video", () => {
  const secondary = recordingReadiness([{...editor,subscription:true}]);
  assert.equal(secondary.ready,false);
  assert.equal(secondary.installed,false);
  assert.match(secondary.message!,/primary Mac/);
  assert.equal(recordingReadiness([{...editor,enabled:false}]).canRestore,false);
  assert.equal(recordingReadiness([]).ready,false);
});

test("separate computers cannot combine their tools to claim restoration", () => {
  const levelOnly = {...editor,tools:{ready:true,recordings:1}};
  const waiting = {...editor,tools:{...editor.tools,ready:false}};
  const state = recordingReadiness([levelOnly,waiting]);
  assert.equal(state.ready,true);
  assert.equal(state.installed,true);
  assert.equal(state.canRestore,false);
  assert.match(state.message!,/video tools/);
  assert.equal(recordingReadiness([waiting,editor]).canRestore,true);
});
