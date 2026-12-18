import assert from "node:assert/strict";
import test from "node:test";
import {
  METRIC_DEFINITIONS, classifyFacebookFormat, classifyInstagramFormat, classifyTikTokFormat, classifyYoutubeFormat, definitionProvider, insightsMetricName,
  instagramFormatFromFields, precisionFor, sponsoredFromFields, visibilityFromFields,
} from "./classify";

test("Instagram: media_product_type first, media_type second", () => {
  assert.equal(classifyInstagramFormat("VIDEO", "REELS"), "reel");
  assert.equal(classifyInstagramFormat("IMAGE", "FEED"), "image");
  assert.equal(classifyInstagramFormat("CAROUSEL_ALBUM", "FEED"), "carousel");
  assert.equal(classifyInstagramFormat("IMAGE", "STORY"), "story");
  assert.equal(classifyInstagramFormat("VIDEO", "STORY"), "story");
  assert.equal(classifyInstagramFormat("VIDEO", "FEED"), "unknown", "a feed video is not claimed to be a reel or a long video");
  assert.equal(classifyInstagramFormat("IMAGE", undefined), "unknown", "an image without a product type could be a story");
  assert.equal(classifyInstagramFormat(undefined, undefined), "unknown");
  assert.equal(instagramFormatFromFields({ "media.media_type": "VIDEO", "media.media_product_type": "REELS" }), "reel", "Business Discovery prefix");
  assert.equal(instagramFormatFromFields({ media_type: "CAROUSEL_ALBUM", media_product_type: "FEED" }), "carousel");
});

test("Facebook: only the permalink the provider returned says reel or photo", () => {
  assert.equal(classifyFacebookFormat("https://www.facebook.com/reel/123456"), "reel");
  assert.equal(classifyFacebookFormat("https://www.facebook.com/estio.demo/reels/123456"), "reel");
  assert.equal(classifyFacebookFormat("https://www.facebook.com/estio.demo/photos/a.1/2/"), "image");
  assert.equal(classifyFacebookFormat("https://www.facebook.com/estio.demo/posts/9001"), "unknown");
  assert.equal(classifyFacebookFormat("https://www.facebook.com/estio.demo/videos/9001"), "unknown");
  assert.equal(classifyFacebookFormat("https://www.facebook.com/estio.demo/posts/reel-of-the-week"), "unknown", "a word in a slug is not a signal");
  assert.equal(classifyFacebookFormat(null), "unknown");
  assert.equal(classifyFacebookFormat("not a url"), "unknown");
});

test("YouTube: short only from the verified /shorts/ signal, never duration", () => {
  const shorts = new Set(["abcDEF12345"]);
  assert.equal(classifyYoutubeFormat("abcDEF12345", shorts), "short");
  assert.equal(classifyYoutubeFormat("ghiJKL67890", shorts), "unknown");
  assert.equal(classifyYoutubeFormat("ghiJKL67890", new Set(), "live"), "live");
  assert.equal(classifyYoutubeFormat("ghiJKL67890", new Set(), "upcoming"), "unknown");
  assert.equal(classifyYoutubeFormat("abcDEF12345", shorts, "live"), "short", "the signal wins");
  assert.equal(classifyTikTokFormat(), "unknown");
});

test("visibility and sponsorship come only from provider markers", () => {
  assert.equal(visibilityFromFields("facebook", { is_hidden: true }), "hidden");
  assert.equal(visibilityFromFields("facebook", { is_published: false }), "hidden");
  assert.equal(visibilityFromFields("facebook", { is_hidden: false, is_published: true }), "visible");
  assert.equal(visibilityFromFields("instagram", { is_hidden: true }), "visible", "the marker is Facebook's");
  assert.equal(sponsoredFromFields("tiktok", { brand_content_toggle: true }), true);
  assert.equal(sponsoredFromFields("tiktok", { brand_content_toggle: false }), false);
  assert.equal(sponsoredFromFields("tiktok", {}), null, "no marker is unknown, never organic");
  assert.equal(sponsoredFromFields("tiktok", { brand_content_toggle: "yes" }), null);
  assert.equal(sponsoredFromFields("instagram", { brand_content_toggle: true }), null);
});

test("every definition is versioned, belongs to one provider and is exact unless the provider rounds", () => {
  for (const [name, def] of Object.entries(METRIC_DEFINITIONS)) {
    assert.equal(name, def.definition);
    assert.match(name, /^(instagram|facebook|tiktok|youtube)\.[A-Za-z_.]+\.v\d+$/);
    assert.equal(definitionProvider(name), name.split(".")[0]);
    assert.equal(precisionFor(name), "exact");
  }
  assert.equal(definitionProvider("tiktok.like_count.v1"), "tiktok");
  assert.equal(definitionProvider("instagram.like_count.v2"), null, "an unknown version is not a known definition");
  assert.equal(definitionProvider("made.up.v1"), null);
  assert.equal(precisionFor("made.up.v1"), "unknown", "an unknown definition is never labelled exact");
});

test("insights metric names cannot collide with the public counts of the same run", () => {
  assert.equal(insightsMetricName("likes"), "insights_likes");
  assert.equal(insightsMetricName("total_interactions"), "insights_total_interactions");
  for (const m of ["views", "reach", "saved", "likes", "comments", "shares", "total_interactions"]) assert.match(insightsMetricName(m), /^[a-z][a-z0-9_]{0,39}$/);
});
