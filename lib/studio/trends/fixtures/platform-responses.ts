/**
 * Test fixtures for the Trends connectors and probe harness: invented, recorded-looking
 * provider responses and a recording fake fetcher. Every id, name, caption and count here
 * is made up. No test using these makes a network call.
 */

export const IG_USER_ID = "17841400000000001";
export const IG_PAGE_ID = "110000000000001";
export const IG_MEDIA_REEL = "17900000000000011";
export const IG_MEDIA_IMAGE = "17900000000000012";
export const IG_MEDIA_CAROUSEL = "17900000000000013";
export const RIVAL_USERNAME = "rival_demo.studio";
export const INACCESSIBLE_USERNAME = "private_person_demo";
export const FB_PAGE_A = "220000000000001";
export const FB_PAGE_B = "220000000000002";
export const FB_RIVAL_PAGE = "330000000000001";
export const FB_INACCESSIBLE_PAGE = "no-such-page-demo";
export const PAGE_TOKEN_A = "PAGE_TOKEN_A_FIXTURE_SECRET";
export const PAGE_TOKEN_B = "PAGE_TOKEN_B_FIXTURE_SECRET";
export const META_TOKEN = "META_USER_TOKEN_FIXTURE_SECRET";
export const TIKTOK_TOKEN = "TIKTOK_TOKEN_FIXTURE_SECRET";
export const YT_TOKEN = "YOUTUBE_OAUTH_TOKEN_FIXTURE_SECRET";
export const YT_API_KEY = "YT_API_KEY_FIXTURE_SECRET_0123456789";
export const YT_VIDEO_A = "abcDEF12345";
export const YT_VIDEO_B = "ghiJKL67890";
export const YT_VIDEO_GONE = "zzzGONE0000";
export const YT_CHANNEL_ID = "UCfixtureChannel000000001";
export const YT_UPLOADS_PLAYLIST = "UUfixtureChannel000000001";

export const instagramLinkedAccounts = {
  data: [
    {
      id: IG_PAGE_ID,
      instagram_business_account: { id: IG_USER_ID, username: "estio_demo_own" },
      access_token: PAGE_TOKEN_A,
    },
  ],
  paging: { cursors: { before: "QVFIUjFixtureBefore", after: "QVFIUjFixtureAfter" } },
};

export const instagramOwnMedia = {
  data: [
    {
      id: IG_MEDIA_REEL, permalink: "https://www.instagram.com/reel/FixtureReel01/", timestamp: "2026-12-10T09:30:00+0000",
      media_type: "VIDEO", media_product_type: "REELS", caption: "Secret caption text about launch week",
      like_count: 4321, comments_count: 87, thumbnail_url: "https://scontent.cdninstagram.com/fixture/reel-thumb.jpg",
    },
    {
      id: IG_MEDIA_IMAGE, permalink: "https://www.instagram.com/p/FixtureImage02/", timestamp: "2026-12-08T17:00:00+0000",
      media_type: "IMAGE", media_product_type: "FEED", caption: "Second invented caption", like_count: 612, comments_count: 9,
      thumbnail_url: "https://scontent.cdninstagram.com/fixture/image-thumb.jpg",
    },
    {
      // Owner hid the like count: the field is absent.
      id: IG_MEDIA_CAROUSEL, permalink: "https://www.instagram.com/p/FixtureCarousel03/", timestamp: "2026-12-05T12:15:00+0000",
      media_type: "CAROUSEL_ALBUM", media_product_type: "FEED", caption: "Third invented caption", comments_count: 4,
    },
  ],
  paging: { cursors: { before: "QVFIUjFixtureBefore", after: "QVFIUjFixtureAfter" }, next: "https://graph.facebook.com/v24.0/fixture?after=QVFIUjFixtureAfter&access_token=NEXT_URL_TOKEN" },
};

export const instagramInsights = {
  data: [
    { name: "views", period: "lifetime", values: [{ value: 98765 }], title: "Views", description: "Fixture description", id: `${IG_MEDIA_REEL}/insights/views/lifetime` },
    { name: "reach", period: "lifetime", values: [{ value: 54321 }], title: "Reach", description: "Fixture description", id: `${IG_MEDIA_REEL}/insights/reach/lifetime` },
    { name: "saved", period: "lifetime", values: [{ value: 765 }], title: "Saves", description: "Fixture description", id: `${IG_MEDIA_REEL}/insights/saved/lifetime` },
    { name: "likes", period: "lifetime", values: [{ value: 4321 }], title: "Likes", description: "Fixture description", id: `${IG_MEDIA_REEL}/insights/likes/lifetime` },
    { name: "comments", period: "lifetime", values: [{ value: 87 }], title: "Comments", description: "Fixture description", id: `${IG_MEDIA_REEL}/insights/comments/lifetime` },
    // `shares` and `total_interactions` are not returned.
  ],
};

export const instagramDiscovery = {
  business_discovery: {
    username: RIVAL_USERNAME,
    followers_count: 25000,
    media_count: 310,
    media: {
      data: [
        {
          id: "17900000000000021", permalink: "https://www.instagram.com/reel/RivalReel01/", timestamp: "2026-12-12T08:00:00+0000",
          media_type: "VIDEO", media_product_type: "REELS", caption: "Rival invented caption one", like_count: 8800, comments_count: 120,
        },
        {
          // Likes hidden by the owner.
          id: "17900000000000022", permalink: "https://www.instagram.com/p/RivalImage02/", timestamp: "2026-12-11T08:00:00+0000",
          media_type: "IMAGE", media_product_type: "FEED", caption: "Rival invented caption two", comments_count: 15,
        },
      ],
      paging: { cursors: { after: "QVFIUjFixtureRivalAfter" } },
    },
  },
  id: IG_USER_ID,
};

export const facebookManagedPages = {
  data: [
    { id: FB_PAGE_A, name: "Estio Demo Page", access_token: PAGE_TOKEN_A },
    { id: FB_PAGE_B, name: "Estio Second Page", access_token: PAGE_TOKEN_B },
  ],
};

export const facebookOwnPosts = {
  data: [
    {
      id: `${FB_PAGE_A}_9001`, created_time: "2026-12-10T09:00:00+0000", permalink_url: "https://www.facebook.com/estio.demo/posts/9001",
      message: "Invented page post message", shares: { count: 12 },
      reactions: { data: [], summary: { total_count: 240 } }, comments: { data: [], summary: { total_count: 18 } },
    },
    {
      // No shares key: Facebook leaves it out.
      id: `${FB_PAGE_A}_9002`, created_time: "2026-12-09T09:00:00+0000", permalink_url: "https://www.facebook.com/estio.demo/posts/9002",
      message: "Second invented page post", reactions: { data: [], summary: { total_count: 31 } }, comments: { data: [], summary: { total_count: 2 } },
    },
  ],
  paging: { cursors: { before: "FbBeforeFixture", after: "FbAfterFixture" }, next: "https://graph.facebook.com/v24.0/fixture?after=FbAfterFixture" },
};

export const facebookPublicPage = {
  id: FB_RIVAL_PAGE, name: "Rival Demo Page", followers_count: 91000,
  posts: {
    data: [
      { id: `${FB_RIVAL_PAGE}_7001`, created_time: "2026-12-11T10:00:00+0000", permalink_url: "https://www.facebook.com/rival.demo/posts/7001", message: "Rival invented post" },
    ],
    paging: { cursors: { before: "FbRivalBefore", after: "FbRivalAfter" } },
  },
};

export const tiktokUserInfo = {
  data: { user: { open_id: "open-id-fixture-0001", display_name: "Demo Maker", follower_count: 1234, video_count: 20 } },
  error: { code: "ok", message: "", log_id: "2026121800000000FIXTURE" },
};

export const tiktokVideoList = {
  data: {
    videos: [
      {
        id: "7300000000000000001", title: "Invented tiktok title", create_time: 1765353000, share_url: "https://www.tiktok.com/@demo/video/7300000000000000001",
        cover_image_url: "https://p16-sign.tiktokcdn.com/fixture/cover1.jpeg", duration: 21,
        view_count: 5000, like_count: 300, comment_count: 12, share_count: 4,
      },
      {
        // Counts the account does not expose are absent.
        id: "7300000000000000002", title: "Second invented title", create_time: 1765000000, share_url: "https://www.tiktok.com/@demo/video/7300000000000000002",
        cover_image_url: "https://p16-sign.tiktokcdn.com/fixture/cover2.jpeg", duration: 33, view_count: 800, comment_count: 1,
      },
    ],
    cursor: 1764000000000,
    has_more: true,
  },
  error: { code: "ok", message: "", log_id: "2026121800000001FIXTURE" },
};

export const youtubeVideos = {
  kind: "youtube#videoListResponse",
  etag: "fixtureEtag",
  items: [
    {
      kind: "youtube#video", etag: "etagA", id: YT_VIDEO_A,
      snippet: {
        publishedAt: "2026-12-01T10:00:00Z", channelId: YT_CHANNEL_ID, title: "Invented video title A", description: "Secret description text",
        thumbnails: { default: { url: "https://i.ytimg.com/vi/abcDEF12345/default.jpg" }, high: { url: "https://i.ytimg.com/vi/abcDEF12345/hqdefault.jpg" } },
        channelTitle: "Invented Channel", tags: ["fixture", "demo"], categoryId: "22", liveBroadcastContent: "none", localized: { title: "x", description: "y" },
      },
      contentDetails: { duration: "PT45S", dimension: "2d", definition: "hd", caption: "false" },
      statistics: { viewCount: "15000", likeCount: "900", commentCount: "41", favoriteCount: "0" },
    },
    {
      // Likes hidden: likeCount absent.
      kind: "youtube#video", etag: "etagB", id: YT_VIDEO_B,
      snippet: {
        publishedAt: "2026-12-02T10:00:00Z", channelId: YT_CHANNEL_ID, title: "Invented video title B", channelTitle: "Invented Channel", liveBroadcastContent: "none",
        thumbnails: { default: { url: "https://i.ytimg.com/vi/ghiJKL67890/default.jpg" } },
      },
      contentDetails: { duration: "PT12M30S" },
      statistics: { viewCount: "220", commentCount: "3", favoriteCount: "0" },
    },
  ],
};

export const youtubeChannelsMine = { kind: "youtube#channelListResponse", items: [{ id: YT_CHANNEL_ID, contentDetails: { relatedPlaylists: { uploads: YT_UPLOADS_PLAYLIST } } }] };
export const youtubePlaylistItems = {
  kind: "youtube#playlistItemListResponse",
  items: [{ contentDetails: { videoId: YT_VIDEO_A } }, { contentDetails: { videoId: YT_VIDEO_B } }],
  nextPageToken: "CAUQAA",
};

// ---- Provider error bodies. Their message text echoes identifiers on purpose. ----

export const ECHOED_IDENTIFIER = "ECHOED_ACCOUNT_IDENTIFIER_12345";

export function metaError(code: number, subcode?: number): unknown {
  return {
    error: {
      message: `(#${code}) Request for ${ECHOED_IDENTIFIER} failed with ${META_TOKEN}`,
      type: "OAuthException", code, ...(subcode !== undefined ? { error_subcode: subcode } : {}), fbtrace_id: "FixtureTrace",
    },
  };
}

export function tiktokError(code: string): unknown {
  return { data: {}, error: { code, message: `Failure for ${ECHOED_IDENTIFIER}`, log_id: "FixtureLog" } };
}

export function youtubeError(status: number, reason: string): unknown {
  return { error: { code: status, message: `Failure for ${ECHOED_IDENTIFIER}`, errors: [{ message: ECHOED_IDENTIFIER, domain: "youtube.quota", reason }] } };
}

// ---- Fake fetcher --------------------------------------------------------------

export interface RecordedCall {
  url: string;
  parsed: URL;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  redirect: RequestRedirect | undefined;
  cache: RequestCache | undefined;
  hasSignal: boolean;
}

export type FakeHandler = (call: RecordedCall) => Response | Promise<Response>;

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** Routes the recorded-looking fixtures by host and path. Unknown routes answer 404. */
export function defaultRouter(call: RecordedCall): Response {
  const { hostname, pathname, searchParams } = call.parsed;
  const clone = <T,>(value: T): T => structuredClone(value);
  if (hostname === "graph.facebook.com") {
    const fields = searchParams.get("fields") ?? "";
    if (/\/me\/accounts$/.test(pathname)) return jsonResponse(clone(fields.includes("access_token") ? facebookManagedPages : instagramLinkedAccounts));
    if (/\/insights$/.test(pathname)) return jsonResponse(clone(instagramInsights));
    if (/\/media$/.test(pathname)) return jsonResponse(clone(instagramOwnMedia));
    if (/\/posts$/.test(pathname)) return jsonResponse(clone(facebookOwnPosts));
    if (fields.startsWith("business_discovery")) return jsonResponse(clone(instagramDiscovery));
    if (fields.includes("followers_count,posts")) return jsonResponse(clone(facebookPublicPage));
  }
  if (hostname === "open.tiktokapis.com") {
    if (pathname === "/v2/user/info/") return jsonResponse(clone(tiktokUserInfo));
    if (pathname === "/v2/video/list/") return jsonResponse(clone(tiktokVideoList));
  }
  if (hostname === "www.googleapis.com") {
    if (pathname === "/youtube/v3/videos") return jsonResponse(clone(youtubeVideos));
    if (pathname === "/youtube/v3/channels") return jsonResponse(clone(youtubeChannelsMine));
    if (pathname === "/youtube/v3/playlistItems") return jsonResponse(clone(youtubePlaylistItems));
  }
  return jsonResponse({ error: { code: 404 } }, 404);
}

/** A fetcher that records every call. Pass a handler to override the default router. */
export function recordingFetcher(handler: FakeHandler = defaultRouter) {
  const calls: RecordedCall[] = [];
  const fetcher = async (input: string, init: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((init.headers ?? {}) as Record<string, string>)) headers[key.toLowerCase()] = value;
    const call: RecordedCall = {
      url: input, parsed: new URL(input), method: init.method ?? "GET", headers, body: typeof init.body === "string" ? init.body : undefined,
      redirect: init.redirect, cache: init.cache, hasSignal: init.signal instanceof AbortSignal,
    };
    calls.push(call);
    return handler(call);
  };
  return { fetcher, calls };
}

/** Every string a fixture response holds that a redacted report must never repeat. */
export const FIXTURE_SECRET_STRINGS: readonly string[] = [
  IG_USER_ID, IG_PAGE_ID, IG_MEDIA_REEL, IG_MEDIA_IMAGE, IG_MEDIA_CAROUSEL, RIVAL_USERNAME, INACCESSIBLE_USERNAME, "estio_demo_own",
  FB_PAGE_A, FB_PAGE_B, FB_RIVAL_PAGE, "Estio Demo Page", "Rival Demo Page", PAGE_TOKEN_A, PAGE_TOKEN_B,
  "Secret caption text about launch week", "Second invented caption", "Rival invented caption", "Invented tiktok title", "Demo Maker",
  "open-id-fixture-0001", "Invented video title", "Secret description text", "Invented Channel", YT_CHANNEL_ID, YT_VIDEO_A, YT_VIDEO_B,
  "instagram.com", "facebook.com", "tiktok.com", "ytimg.com", "QVFIUjFixture", "FbAfterFixture", "CAUQAA", "NEXT_URL_TOKEN",
  "2026-12-10", "2026-12-12", ECHOED_IDENTIFIER,
];

/** Every number of three or more digits in the fixtures. A redacted report must never repeat one. */
export const FIXTURE_SECRET_NUMBERS: readonly number[] = [4321, 612, 98765, 54321, 765, 8800, 120, 25000, 310, 240, 91000, 1234, 5000, 300, 15000, 900, 220, 1765353000, 1764000000000];
