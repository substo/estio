import assert from "node:assert/strict";
import test from "node:test";
import { MANUAL_LINK_IMPLIES, parseTrendsLink } from "./link-intake";

function link(input: unknown) {
  const r = parseTrendsLink(input);
  assert.ok(r.ok, `expected ok for ${String(input)}, got ${JSON.stringify(r)}`);
  return r.link;
}
const reason = (input: unknown) => {
  const r = parseTrendsLink(input);
  assert.equal(r.ok, false, String(input));
  return r.ok ? null : r.reason;
};

test("a recognised link implies no monitoring, media, score or processing", () => {
  assert.deepEqual(MANUAL_LINK_IMPLIES, { monitoring: false, media: false, score: false, processing: false });
});

test("Instagram post, reel, reels, tv and profile", () => {
  assert.deepEqual(link("https://www.instagram.com/p/Cabc123XyZ/?igsh=abc&utm_source=x#frag"),
    { platform: "instagram", kind: "post", externalId: "Cabc123XyZ", canonicalUrl: "https://www.instagram.com/p/Cabc123XyZ/", format: "unknown", author: null });
  assert.equal(link("https://instagram.com/reel/Cabc123XyZ").canonicalUrl, "https://www.instagram.com/reel/Cabc123XyZ/");
  assert.equal(link("https://instagram.com/reel/Cabc123XyZ").format, "reel");
  assert.equal(link("https://www.instagram.com/reels/Cabc123XyZ/").canonicalUrl, "https://www.instagram.com/reel/Cabc123XyZ/");
  assert.equal(link("https://www.instagram.com/tv/Cabc123XyZ/").format, "long_video");
  const legacy = link("https://www.instagram.com/SomeUser/reel/Cabc123XyZ/");
  assert.equal(legacy.author, "someuser");
  const profile = link("https://WWW.Instagram.com/Some.User/?hl=en");
  assert.deepEqual(profile, { platform: "instagram", kind: "profile", externalId: "some.user", canonicalUrl: "https://www.instagram.com/some.user/", format: "unknown", author: "some.user" });
});

test("Instagram reserved paths and bad codes are not posts or profiles", () => {
  assert.equal(reason("https://www.instagram.com/explore/"), "not_a_post_or_profile");
  assert.equal(reason("https://www.instagram.com/reels/"), "not_a_post_or_profile");
  assert.equal(reason("https://www.instagram.com/stories/user/123/"), "not_a_post_or_profile");
  assert.equal(reason("https://www.instagram.com/p/ab/"), "not_a_post_or_profile");
  assert.equal(reason("https://www.instagram.com/"), "not_a_post_or_profile");
});

test("TikTok post, profile and short links", () => {
  assert.deepEqual(link("https://www.tiktok.com/@some.user/video/7312345678901234567?is_from_webapp=1&sender_device=pc"),
    { platform: "tiktok", kind: "post", externalId: "7312345678901234567", canonicalUrl: "https://www.tiktok.com/@some.user/video/7312345678901234567", format: "unknown", author: "some.user" });
  assert.equal(link("https://tiktok.com/@some.user").kind, "profile");
  assert.equal(link("https://www.tiktok.com/@some.user").canonicalUrl, "https://www.tiktok.com/@some.user");
  for (const url of ["https://vm.tiktok.com/ZMabc123/", "https://vt.tiktok.com/ZSabc123", "https://www.tiktok.com/t/ZTabc123/"]) {
    const l = link(url);
    assert.equal(l.kind, "short_link");
    assert.equal(l.externalId, null);
    assert.equal(l.platform, "tiktok");
  }
  assert.equal(link("https://vt.tiktok.com/ZSabc123?utm_source=x").canonicalUrl, "https://vt.tiktok.com/ZSabc123/");
  assert.equal(reason("https://www.tiktok.com/discover"), "not_a_post_or_profile");
  assert.equal(reason("https://www.tiktok.com/@user/video/abc"), "not_a_post_or_profile");
});

test("Facebook posts, reels, watch, videos, permalink, profile and short links", () => {
  assert.deepEqual(link("https://www.facebook.com/SomePage/posts/pfbid02abcDEF123?ref=share&fbclid=x"),
    { platform: "facebook", kind: "post", externalId: "pfbid02abcDEF123", canonicalUrl: "https://www.facebook.com/SomePage/posts/pfbid02abcDEF123", format: "unknown", author: "SomePage" });
  assert.equal(link("https://m.facebook.com/reel/123456789012345?mibextid=x").canonicalUrl, "https://www.facebook.com/reel/123456789012345");
  assert.equal(link("https://web.facebook.com/reel/123456789012345").format, "reel");
  assert.equal(link("https://www.facebook.com/watch/?v=123456789&t=5&extra=1").canonicalUrl, "https://www.facebook.com/watch/?v=123456789");
  assert.equal(link("https://facebook.com/SomePage/videos/123456789/").canonicalUrl, "https://www.facebook.com/SomePage/videos/123456789");
  const perma = link("https://www.facebook.com/permalink.php?story_fbid=pfbid0abc123&id=100012345678&utm_x=1");
  assert.equal(perma.canonicalUrl, "https://www.facebook.com/permalink.php?story_fbid=pfbid0abc123&id=100012345678");
  assert.equal(perma.externalId, "100012345678_pfbid0abc123");
  assert.deepEqual(link("https://www.facebook.com/SomePage/?locale=en"),
    { platform: "facebook", kind: "profile", externalId: "SomePage", canonicalUrl: "https://www.facebook.com/SomePage", format: "unknown", author: "SomePage" });
  assert.equal(link("https://fb.watch/abc123/").kind, "short_link");
  assert.equal(link("https://www.facebook.com/share/r/1AbCdEf/").canonicalUrl, "https://www.facebook.com/share/r/1AbCdEf/");
  assert.equal(link("https://www.facebook.com/share/1AbCdEf").kind, "short_link");
});

test("Facebook reserved paths are not posts or profiles", () => {
  for (const url of [
    "https://www.facebook.com/groups/123456/", "https://www.facebook.com/login/", "https://www.facebook.com/events/123456/",
    "https://www.facebook.com/messages/t/123", "https://www.facebook.com/watch/", "https://www.facebook.com/profile.php?id=100012345678",
    "https://www.facebook.com/",
  ]) assert.equal(reason(url), "not_a_post_or_profile", url);
});

test("YouTube watch, shorts, live, embed, youtu.be and channels", () => {
  const watch = link("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123&t=42s&utm_source=x");
  assert.deepEqual(watch, { platform: "youtube", kind: "post", externalId: "dQw4w9WgXcQ", canonicalUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", format: "unknown", author: null });
  const short = link("https://www.youtube.com/shorts/dQw4w9WgXcQ?feature=share");
  assert.equal(short.format, "short");
  assert.equal(short.canonicalUrl, "https://www.youtube.com/shorts/dQw4w9WgXcQ");
  const live = link("https://m.youtube.com/live/dQw4w9WgXcQ");
  assert.equal(live.format, "live");
  assert.equal(live.canonicalUrl, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(link("https://youtu.be/dQw4w9WgXcQ?si=abc").externalId, "dQw4w9WgXcQ");
  assert.equal(link("https://www.youtube.com/embed/dQw4w9WgXcQ").format, "unknown");
  const handle = link("https://www.youtube.com/@SomeChannel?sub_confirmation=1");
  assert.deepEqual([handle.kind, handle.externalId, handle.canonicalUrl], ["profile", "@SomeChannel", "https://www.youtube.com/@SomeChannel"]);
  const channelId = "UC" + "a".repeat(22);
  assert.equal(link(`https://www.youtube.com/channel/${channelId}`).externalId, channelId);
  assert.equal(reason("https://www.youtube.com/feed/subscriptions"), "not_a_post_or_profile");
  assert.equal(reason("https://www.youtube.com/watch?v=short"), "not_a_post_or_profile");
});

test("insecure, credentialed, ported, oversized and malformed input is invalid_url", () => {
  for (const input of [
    "http://www.instagram.com/p/Cabc123XyZ/", "https://user:pw@www.instagram.com/p/Cabc123XyZ/", "https://www.instagram.com:8443/p/Cabc123XyZ/",
    "https://www.instagram.com/" + "a".repeat(2100), "not a url", "", "   ", null, undefined, 42, {}, "javascript:alert(1)",
    "https://www.instagram.com/p/Cabc123XyZ/ extra",
  ]) assert.equal(reason(input), "invalid_url", String(input));
});

test("unsupported hosts, including look-alikes, are unsupported_platform", () => {
  for (const url of [
    "https://example.com/p/Cabc123XyZ/", "https://twitter.com/user/status/1", "https://www.instagram.com.evil.test/p/Cabc123XyZ/",
    "https://notinstagram.com/p/Cabc123XyZ/", "https://music.youtube.com/watch?v=dQw4w9WgXcQ", "https://l.facebook.com/l.php?u=x",
  ]) assert.equal(reason(url), "unsupported_platform", url);
});

test("surrounding whitespace is trimmed", () => {
  assert.equal(link("  https://www.instagram.com/reel/Cabc123XyZ/\n").externalId, "Cabc123XyZ");
});
