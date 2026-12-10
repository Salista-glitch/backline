import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bookableDates,
  describeSlots,
  isOpeningHour,
  slotHasStarted,
  studioTime,
} from "../src/slots.js";

test("Johannesburg's date advances at its midnight", () => {
  assert.deepEqual(studioTime(new Date("2026-11-30T22:05:00Z")), {
    date: "2026-12-01",
    hour: 0,
  });
});

test("the seven-day calendar crosses month and year boundaries", () => {
  const dates = bookableDates("2026-12-30");
  assert.equal(dates.length, 7);
  assert.equal(dates[0], "2026-12-30");
  assert.equal(dates[2], "2027-01-01");
  assert.equal(dates.at(-1), "2027-01-05");
});

test("an hour must be an integer in the studio's operating range", () => {
  assert.equal(isOpeningHour(10), true);
  assert.equal(isOpeningHour(17), true);

  for (const value of [9, 18, 13.5, "13", null]) {
    assert.equal(isOpeningHour(value), false);
  }
});

test("a slot stops accepting new bookings at its start hour", () => {
  const localTime = { date: "2026-11-30", hour: 11 };
  assert.equal(slotHasStarted("2026-11-30", 11, localTime), true);
  assert.equal(slotHasStarted("2026-11-30", 12, localTime), false);
  assert.equal(slotHasStarted("2026-12-01", 10, localTime), false);
});

test("availability shows passed, reserved, and available slots", () => {
  const slots = describeSlots("2026-11-30", { date: "2026-11-30", hour: 10 }, [11]);
  assert.deepEqual(slots.slice(0, 3), [
    { hour: 10, status: "past" },
    { hour: 11, status: "reserved" },
    { hour: 12, status: "available" },
  ]);
  assert.deepEqual(slots.at(-1), { hour: 17, status: "available" });
});
