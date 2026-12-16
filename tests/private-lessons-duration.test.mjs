import test from "node:test";
import assert from "node:assert/strict";
import {
  DURATIONS,
  allowedBookingWindow,
  allowedPublishWindow
} from "../src/lib/private-lessons.js";

test("private lesson booking supports both approved durations", () => {
  assert.deepEqual(DURATIONS, [30, 60]);
});

test("30-minute appointments fit a single published half-hour block", () => {
  assert.equal(allowedBookingWindow("2026-12-21", "20:00", 30), true);
  assert.equal(allowedBookingWindow("2026-12-21", "20:00", 60), true);
  assert.equal(allowedPublishWindow("2026-12-21", "20:00", "20:30"), true);
});

test("60-minute appointments require the full consecutive hour inside approved hours", () => {
  assert.equal(allowedBookingWindow("2026-12-26", "16:30", 30), true);
  assert.equal(allowedBookingWindow("2026-12-26", "16:30", 60), false);
  assert.equal(allowedBookingWindow("2026-12-27", "13:30", 30), true);
  assert.equal(allowedBookingWindow("2026-12-27", "13:30", 60), false);
  assert.equal(allowedBookingWindow("2026-12-27", "15:00", 30), false);
});

test("availability windows must be aligned and remain within approved hours", () => {
  assert.equal(allowedPublishWindow("2026-12-21", "20:00", "20:30"), true);
  assert.equal(allowedPublishWindow("2026-12-21", "20:00", "20:45"), false);
  assert.equal(allowedPublishWindow("2026-12-27", "14:00", "14:30"), false);
});
