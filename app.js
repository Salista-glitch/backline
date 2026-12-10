import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import express from "express";
import {
  cancelBooking,
  equipmentExists,
  findSession,
  insertBooking,
  insertSession,
  listBookings,
  listEquipment,
  makePool,
  reservedHours,
} from "./src/db.js";
import {
  bookableDates,
  closingHour,
  describeSlots,
  isOpeningHour,
  slotHasStarted,
  studioTime,
  timeZone,
} from "./src/slots.js";

const publicDirectory = fileURLToPath(new URL("./public/", import.meta.url));
const guestLifetime = 24 * 60 * 60 * 1000;
const equipmentIdPattern = /^[a-z0-9-]{1,48}$/;
const bookingIdPattern = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

function publicError(response, status, code, message) {
  return response.status(status).json({ code, message });
}

function tokenHash(token) {
  return createHash("sha256").update(token).digest("hex");
}

function readGuestToken(request, cookieName) {
  const prefix = `${cookieName}=`;

  for (const cookie of (request.get("cookie") ?? "").split(";")) {
    const trimmedCookie = cookie.trim();

    if (trimmedCookie.startsWith(prefix)) {
      const token = trimmedCookie.slice(prefix.length);
      return tokenPattern.test(token) ? token : null;
    }
  }

  return null;
}

function allowWrite(request, secureCookies) {
  const fetchSite = request.get("sec-fetch-site");

  if (fetchSite && fetchSite !== "same-origin") {
    return false;
  }

  const origin = request.get("origin");

  // Command-line clients may omit Origin. Browsers set it on cross-origin writes.
  if (!origin) {
    return true;
  }

  const host = request.get("host");
  return origin === `https://${host}` || (!secureCookies && origin === `http://${host}`);
}

export function createApp({ pool, now = () => new Date(), secureCookies = false }) {
  const app = express();
  const cookieName = secureCookies ? "__Host-backline_guest" : "backline_guest";
  app.disable("x-powered-by");

  async function guestId(request) {
    const token = readGuestToken(request, cookieName);
    return token ? findSession(pool, tokenHash(token)) : null;
  }

  app.use((_request, response, next) => {
    response.set({
      "Content-Security-Policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      "Referrer-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    });
    next();
  });

  app.use("/api", (request, response, next) => {
    response.set("Cache-Control", "no-store");

    if (!pool) {
      return publicError(response, 503, "database_unavailable", "The booking database is unavailable.");
    }

    if (["POST", "DELETE"].includes(request.method) && !allowWrite(request, secureCookies)) {
      return publicError(response, 403, "wrong_origin", "Open the booking app directly to make changes.");
    }

    next();
  });
  app.use("/api", express.json({ limit: "4kb" }));

  app.get("/api/health", async (_request, response) => {
    await pool.query("SELECT id FROM equipment LIMIT 1");
    response.json({ status: "ok" });
  });

  app.get("/api/catalog", async (_request, response) => {
    const equipment = await listEquipment(pool);
    const localTime = studioTime(now());
    const dates = bookableDates(localTime.date);
    const firstDate = slotHasStarted(dates[0], closingHour - 1, localTime) ? dates[1] : dates[0];
    response.json({ equipment, dates, firstDate, timeZone });
  });

  app.post("/api/session", async (request, response) => {
    if (await guestId(request)) {
      return response.sendStatus(204);
    }

    const token = randomBytes(32).toString("base64url");
    await insertSession(pool, tokenHash(token));

    response.cookie(cookieName, token, {
      httpOnly: true,
      sameSite: "strict",
      secure: secureCookies,
      path: "/",
      maxAge: guestLifetime,
    });
    response.sendStatus(204);
  });

  app.get("/api/equipment/:equipmentId/availability", async (request, response) => {
    const { equipmentId } = request.params;
    const { date } = request.query;
    const localTime = studioTime(now());

    if (!bookableDates(localTime.date).includes(date)) {
      return publicError(response, 400, "invalid_date", "Choose a date from the next seven days.");
    }

    if (!equipmentIdPattern.test(equipmentId) || !await equipmentExists(pool, equipmentId)) {
      return publicError(response, 404, "unknown_equipment", "That equipment is unavailable.");
    }

    const sessionId = await guestId(request);
    const booked = sessionId ? await reservedHours(pool, sessionId, equipmentId, date) : [];
    response.json({ date, slots: describeSlots(date, localTime, booked) });
  });

  app.get("/api/bookings", async (request, response) => {
    const sessionId = await guestId(request);
    const bookings = sessionId ? await listBookings(pool, sessionId, studioTime(now())) : [];
    response.json({ bookings });
  });

  app.post("/api/bookings", async (request, response) => {
    const { equipmentId, date, hour } = request.body ?? {};
    const localTime = studioTime(now());

    if (typeof equipmentId !== "string" || !equipmentIdPattern.test(equipmentId) ||
        !bookableDates(localTime.date).includes(date) || !isOpeningHour(hour)) {
      return publicError(response, 400, "invalid_booking", "Choose an item, date and one-hour studio slot.");
    }

    if (slotHasStarted(date, hour, localTime)) {
      return publicError(response, 409, "slot_started", "That slot has already started. Choose a later time.");
    }

    const sessionId = await guestId(request);
    if (!sessionId) {
      return publicError(response, 401, "demo_expired", "Start a new guest demo to book this slot.");
    }

    if (!await equipmentExists(pool, equipmentId)) {
      return publicError(response, 404, "unknown_equipment", "That equipment is unavailable.");
    }

    const booking = await insertBooking(pool, sessionId, equipmentId, date, hour);
    if (!booking) {
      if (!await guestId(request)) {
        return publicError(response, 401, "demo_expired", "Start a new guest demo to book this slot.");
      }

      return publicError(response, 409, "slot_taken", "That slot was just booked. Try another time.");
    }

    response.status(201).json({ booking: { id: booking.id, equipmentId, date, hour } });
  });

  app.delete("/api/bookings/:bookingId", async (request, response) => {
    const { bookingId } = request.params;
    const sessionId = await guestId(request);

    if (!bookingIdPattern.test(bookingId) || !sessionId ||
        !await cancelBooking(pool, sessionId, bookingId, studioTime(now()))) {
      return publicError(response, 404, "booking_unavailable", "This booking is unavailable in your demo.");
    }

    response.sendStatus(204);
  });

  app.use("/api", (_request, response) => {
    publicError(response, 404, "not_found", "This API route does not exist.");
  });

  app.use(express.static(publicDirectory));

  app.use((error, _request, response, next) => {
    if (response.headersSent) {
      return next(error);
    }

    if (error.type === "entity.parse.failed" || error instanceof URIError) {
      return publicError(response, 400, "bad_request", "This request could not be read.");
    }

    if (error.type === "entity.too.large") {
      return publicError(response, 413, "request_too_large", "This request is too large.");
    }

    // Error messages can contain query values. Log only the category.
    console.error("Backline request failed.", error.code ?? error.name);
    return publicError(response, 503, "request_failed", "The booking service is unavailable. Try again.");
  });

  return app;
}

const connectionString = process.env.DATABASE_URL;
const app = createApp({
  pool: connectionString ? makePool(connectionString) : null,
  secureCookies: process.env.VERCEL === "1" || process.env.NODE_ENV === "production",
});

export default app;
