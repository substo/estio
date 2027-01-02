import test from "node:test";
import assert from "node:assert/strict";
import { releaseTopic } from "./release-preferences";

test("release context follows the subject across both apps", () => {
  for (const topic of ["ship", "/ship", "deploy", "Deployment safety", "Release keeper", "Live previews",
    "Google Cloud Build", "build costs", "Mac disk admission", "disk  space", "Disc cleanup"]) {
    assert.equal(releaseTopic(topic), true, topic);
  }
  for (const topic of ["shipping address", "Studio video preview", "episode release date", "Property costs",
    "Build a website", "Contact import", "Mac voice readiness", "Storage for video uploads"]) {
    assert.equal(releaseTopic(topic), false, topic);
  }
});
