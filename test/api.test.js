import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { createApp } from "../app.js";
import { makePool } from "../src/db.js";
import { migrate } from "../scripts/migrate.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error("Set TEST_DATABASE_URL to a separate PostgreSQL database for this test.");
}
if (testDatabaseUrl === process.env.DATABASE_URL) {
  throw new Error("Use a separate database for integration tests.");
}

const pool = makePool(testDatabaseUrl);
let server;
let base;
const createdTokens = [];
const opening = { equipmentId: "valve-combo", date: "2026-12-01", hour: 10 };

before(async () => {
  await migrate(pool);
  const app = createApp({ pool, now: () => new Date("2026-11-30T10:15:00Z") });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  try {
    if (createdTokens.length) {
      const hashes = createdTokens.map((token) => createHash("sha256").update(token).digest("hex"));
      // Remove only guest sessions created by this test run.
      await pool.query("DELETE FROM demo_sessions WHERE token_hash = ANY($1::text[])", [hashes]);
    }
  } finally {
    await pool.end();
  }
});

async function guest() {
  const response = await fetch(`${base}/api/session`, { method: "POST" });
  assert.equal(response.status, 204);
  const setCookie = response.headers.get("set-cookie");
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  const cookie = setCookie.split(";")[0];
  createdTokens.push(cookie.slice(cookie.indexOf("=") + 1));
  return cookie;
}

function reserve(cookie, booking = opening) {
  const headers = { "Content-Type": "application/json" };
  if (cookie) {
    headers.Cookie = cookie;
  }

  return fetch(`${base}/api/bookings`, {
    method: "POST",
    headers,
    body: JSON.stringify(booking),
  });
}

function cancel(cookie, bookingId) {
  return fetch(`${base}/api/bookings/${bookingId}`, {
    method: "DELETE",
    headers: { Cookie: cookie },
  });
}

async function availability(cookie) {
  const url = `${base}/api/equipment/${opening.equipmentId}/availability?date=${opening.date}`;
  const response = await fetch(url, { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  const { slots } = await response.json();
  return slots.find((slot) => slot.hour === opening.hour).status;
}

test("public catalogue loads the migrated gear and the studio date range", async () => {
  const response = await fetch(`${base}/api/catalog`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const catalog = await response.json();
  assert.equal(catalog.equipment.length, 4);
  assert.equal(catalog.timeZone, "Africa/Johannesburg");
  assert.equal(catalog.dates[0], "2026-11-30");
});

test("two competing requests produce exactly one active booking in PostgreSQL", async () => {
  const cookie = await guest();
  const responses = await Promise.all([reserve(cookie), reserve(cookie)]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
  const conflict = await responses.find((response) => response.status === 409).json();
  assert.equal(conflict.code, "slot_taken");

  const token = cookie.slice(cookie.indexOf("=") + 1);
  const hash = createHash("sha256").update(token).digest("hex");
  const result = await pool.query(`
    SELECT count(*)::int AS total
    FROM bookings
    JOIN demo_sessions ON demo_sessions.id = bookings.demo_session_id
    WHERE token_hash = $1 AND equipment_id = $2 AND booking_date = $3
      AND slot_hour = $4 AND cancelled_at IS NULL
  `, [hash, opening.equipmentId, opening.date, opening.hour]);
  assert.equal(result.rows[0].total, 1);
  assert.equal(await availability(cookie), "reserved");
});

test("each guest can see and cancel only the bookings in their demo", async () => {
  const firstGuest = await guest();
  const secondGuest = await guest();
  const created = await reserve(firstGuest);
  assert.equal(created.status, 201);
  const { booking } = await created.json();

  const otherBookings = await fetch(`${base}/api/bookings`, { headers: { Cookie: secondGuest } });
  assert.deepEqual(await otherBookings.json(), { bookings: [] });
  assert.equal((await cancel(secondGuest, booking.id)).status, 404);
  assert.equal(await availability(secondGuest), "available");
  assert.equal((await reserve(secondGuest)).status, 201);
});

test("cancellation preserves history, tolerates a retry, and frees the slot", async () => {
  const cookie = await guest();
  const first = await reserve(cookie);
  const { booking } = await first.json();
  assert.equal((await cancel(cookie, booking.id)).status, 204);
  const query = "SELECT cancelled_at FROM bookings WHERE id = $1";
  const cancelled = await pool.query(query, [booking.id]);
  assert.ok(cancelled.rows[0].cancelled_at);

  assert.equal((await cancel(cookie, booking.id)).status, 204);
  const repeated = await pool.query(query, [booking.id]);
  assert.deepEqual(repeated.rows[0], cancelled.rows[0]);
  assert.equal(await availability(cookie), "available");
  assert.equal((await reserve(cookie)).status, 201);
});

test("invalid hours, expired times, and missing sessions cannot create bookings", async () => {
  const cookie = await guest();
  assert.equal((await reserve(cookie, { ...opening, hour: "10" })).status, 400);
  assert.equal((await reserve(cookie, { ...opening, hour: 18 })).status, 400);
  assert.equal((await reserve(cookie, { ...opening, date: "2026-12-10" })).status, 400);
  assert.equal((await reserve(cookie, { ...opening, date: "2026-11-30" })).status, 409);
  assert.equal((await reserve(null)).status, 401);
});

test("expired sessions are replaced and cross-origin writes are declined", async () => {
  const cookie = await guest();
  const token = cookie.slice(cookie.indexOf("=") + 1);
  const hash = createHash("sha256").update(token).digest("hex");
  await pool.query(`
    UPDATE demo_sessions
    SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day'
    WHERE token_hash = $1
  `, [hash]);
  assert.equal((await reserve(cookie)).status, 401);

  const request = await fetch(`${base}/api/session`, {
    method: "POST",
    headers: { Origin: "https://another.example", "Sec-Fetch-Site": "cross-site" },
  });
  assert.equal(request.status, 403);
  assert.equal(request.headers.get("set-cookie"), null);

  const fresh = await fetch(`${base}/api/session`, { method: "POST", headers: { Cookie: cookie } });
  assert.equal(fresh.status, 204);
  const freshToken = fresh.headers.get("set-cookie").split(";")[0].split("=")[1];
  createdTokens.push(freshToken);
  assert.notEqual(freshToken, token);
});
