import { makePool } from "../src/db.js";

const pool = makePool(process.env.DATABASE_URL);
try {
  const result = await pool.query("DELETE FROM demo_sessions WHERE expires_at <= now()");
  console.log(`Removed ${result.rowCount} expired demo sessions and their bookings.`);
} finally {
  await pool.end();
}
