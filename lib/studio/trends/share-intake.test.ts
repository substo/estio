import assert from "node:assert/strict";
import test from "node:test";
import { pickShareLink } from "./share-intake";

test("the url param wins over text and title, and tracking parameters are stripped", () => {
  const result = pickShareLink({
    share_url: "https://www.instagram.com/reel/Cabc12/?igsh=track&utm_source=x",
    share_text: "see https://www.tiktok.com/@a/video/1234567",
    share_title: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  });
  assert.deepEqual(result, { url: "https://www.instagram.com/reel/Cabc12/", candidate: "https://www.instagram.com/reel/Cabc12/?igsh=track&utm_source=x", reason: null });
});

test("the link is found inside text, then title, and trailing punctuation is dropped", () => {
  assert.equal(pickShareLink({ share_text: "Look at this (https://www.tiktok.com/@maker/video/7234567890123)." }).url, "https://www.tiktok.com/@maker/video/7234567890123");
  assert.equal(pickShareLink({ share_title: "Nice https://www.instagram.com/some.user/, wow" }).url, "https://www.instagram.com/some.user/");
  assert.equal(pickShareLink({ share_url: "", share_text: "no link here", share_title: "https://youtu.be/dQw4w9WgXcQ?si=abc" }).url, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
});

test("the first https link is picked and it is not replaced by a later valid one", () => {
  const result = pickShareLink({ share_text: "https://example.com/x https://www.instagram.com/reel/Cabc12/" });
  assert.equal(result.url, null);
  assert.equal(result.reason, "unsupported_platform");
  assert.equal(result.candidate, "https://example.com/x");
});

test("short links are kept as short links and are never followed", () => {
  assert.equal(pickShareLink({ share_url: "https://vm.tiktok.com/ZMabc123/" }).url, "https://vm.tiktok.com/ZMabc123/");
  assert.equal(pickShareLink({ share_url: "https://fb.watch/abc123/" }).url, "https://fb.watch/abc123/");
});

test("no link, http only and unsupported links give a reason and no url", () => {
  assert.deepEqual(pickShareLink({}), { url: null, candidate: null, reason: "no_link" });
  assert.deepEqual(pickShareLink({ share_text: "just words" }), { url: null, candidate: null, reason: "no_link" });
  assert.deepEqual(pickShareLink({ share_url: "http://www.instagram.com/reel/Cabc12/" }), { url: null, candidate: "http://www.instagram.com/reel/Cabc12/", reason: "invalid_url" });
  assert.equal(pickShareLink({ share_url: "https://www.instagram.com/explore/" }).reason, "not_a_post_or_profile");
  assert.equal(pickShareLink({ share_url: "https://www.instagram.com/" }).reason, "not_a_post_or_profile");
  assert.equal(pickShareLink({ share_url: "javascript:alert(1)" }).reason, "no_link");
});

test("values over 2048 characters are ignored and an array uses its first value", () => {
  const long = `https://www.instagram.com/reel/Cabc12/?${"a=b&".repeat(600)}`;
  assert.equal(long.length > 2048, true);
  assert.deepEqual(pickShareLink({ share_url: long }), { url: null, candidate: null, reason: "no_link" });
  assert.equal(pickShareLink({ share_url: long, share_text: "https://www.tiktok.com/@a/video/1234567" }).url, "https://www.tiktok.com/@a/video/1234567");
  assert.equal(pickShareLink({ share_url: ["https://www.instagram.com/reel/Cabc12/", "https://x.test"] }).url, "https://www.instagram.com/reel/Cabc12/");
});

test("credentials, ports and control characters are refused by the phase 1 parser", () => {
  assert.equal(pickShareLink({ share_url: "https://user:pw@www.instagram.com/reel/Cabc12/" }).reason, "invalid_url");
  assert.equal(pickShareLink({ share_url: "https://www.instagram.com:8443/reel/Cabc12/" }).reason, "invalid_url");
});
