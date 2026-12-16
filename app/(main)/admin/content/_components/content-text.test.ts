import assert from "node:assert/strict";
import test from "node:test";
import { liveBase, saveFailureText } from "./content-text";

test("save failures read as sentences", () => {
    assert.equal(saveFailureText("Unauthorized"), "Only Location admins can change this page.");
    assert.equal(saveFailureText(undefined), "The changes could not be saved. Try again.");
    assert.equal(saveFailureText("Error saving page. Slug might be duplicate."), "Error saving page. Slug might be duplicate.");
});

test("live address uses https, and http with a port on localhost", () => {
    assert.equal(liveBase("example.com"), "https://example.com");
    assert.equal(liveBase("localhost"), "http://localhost:3000");
    assert.equal(liveBase(null), "https://");
});
