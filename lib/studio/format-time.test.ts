import assert from "node:assert/strict";
import test from "node:test";
import { formatStudioTime, validTimeZone } from "./format-time";

test("formats an instant in the Location's time zone and names the zone", () => {
  assert.match(formatStudioTime("2026-12-14T06:00:00Z", "Europe/Nicosia"), /14 Dec 2026, 08:00 (GMT\+2|EET)/);
  assert.match(formatStudioTime("2026-12-14T06:00:00Z", "America/New_York"), /14 Dec 2026, 01:00/);
  assert.equal(formatStudioTime("2026-12-14T06:00:00Z", "UTC", "date"), "14 Dec 2026");
});

test("an unknown or missing zone falls back to the runtime zone instead of throwing", () => {
  assert.equal(validTimeZone("Not/AZone"), false);
  assert.equal(validTimeZone(null), false);
  assert.ok(formatStudioTime("2026-12-14T06:00:00Z", "Not/AZone").length > 0);
  assert.equal(formatStudioTime("not a date", "UTC"), "");
  assert.equal(formatStudioTime(null), "");
});
