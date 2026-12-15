import { strict as assert } from "node:assert";
import test from "node:test";
import { slideFormats } from "./slide-formats";

const cap = 500 * 1024 ** 2;
const video = (format_id: string, height: number, size: Record<string, number> = {}) =>
  ({ format_id, height, width: height * 16 / 9, vcodec: "avc1", ext: "mp4", ...size });
const ids = (formats: unknown, duration: number) => slideFormats(formats, duration, cap).map(format => format.id);

test("picks the highest fitting resolution as duration increases", () => {
  const formats = [video("4k", 2160, { tbr: 5000 }), video("1440", 1440, { tbr: 3000 }),
    video("1080", 1080, { tbr: 1900 }), video("720", 720, { tbr: 550 })];
  assert.deepEqual(ids(formats, 600), ["4k", "1440", "1080", "720"]);
  assert.deepEqual(ids(formats, 1125), ["1440", "1080", "720"]);
  assert.deepEqual(ids(formats, 1500), ["1080", "720"]);
  assert.deepEqual(ids(formats, 7200), ["720"]);
});

test("uses exact sizes before estimates and tries unknown HD before SD", () => {
  assert.deepEqual(ids([video("exact", 1440, { filesize: cap, filesize_approx: cap * 2 }),
    video("unknown", 2160), video("approx", 2160, { filesize_approx: cap + 1 }),
    video("low", 480, { filesize_approx: cap / 2 })], 1125), ["exact", "unknown", "low"]);
});

test("rejects unplayable entries and uses the short edge for portrait feeds", () => {
  assert.deepEqual(ids([{ ...video("portrait", 1920, { filesize: 500 }), width: 1080 },
    video("720", 720, { filesize: 200 }), video("720", 720, { filesize: 200 }),
    { ...video("audio", 800, { filesize: 50 }), vcodec: "none" },
    { ...video("drm", 2160), has_drm: true }, video("not/a/format", 2160)], 50), ["portrait", "720"]);
  assert.deepEqual(ids([video("oversized", 1080, { filesize: cap + 1 })], 50), []);
});

test("long videos on M1 and M2 prefer legible, accelerated renditions", () => {
  const high = { ...video("4k-av1", 2160, { filesize: cap - 1 }), vcodec: "av01" };
  const fullHd = { ...video("1080-av1", 1080), vcodec: "av01" };
  const accelerated = video("1080-h264", 1080, { filesize: cap / 3 });
  const softwareOnly = [high, fullHd];
  const formats = [...softwareOnly, accelerated];
  for (const chip of ["Apple M1", "Apple M2 Max"]) {
    assert.equal(slideFormats(formats, 1125, cap, chip)[0].id, accelerated.format_id);
    assert.equal(slideFormats(softwareOnly, 1125, cap, chip)[0].id, fullHd.format_id);
  }
  assert.equal(slideFormats(formats, 599, cap, "Apple M1")[0].id, high.format_id);
  assert.equal(slideFormats(formats, 1125, cap, "Apple M3")[0].id, high.format_id);
});
