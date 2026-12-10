import pg from "pg";

export function makePool(connectionString) {
  if (!connectionString) {
    throw new Error("Set DATABASE_URL before connecting to PostgreSQL.");
  }

  const pool = new pg.Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
  });

  pool.on("error", (error) => {
    console.error("A database connection closed unexpectedly.", error.code ?? error.name);
  });

  return pool;
}

export async function listEquipment(pool) {
  const result = await pool.query(`
    SELECT id, name, category, description
    FROM equipment
    ORDER BY sort_order, id
  `);

  return result.rows;
}

export async function equipmentExists(pool, equipmentId) {
  const result = await pool.query(
    "SELECT id FROM equipment WHERE id = $1",
    [equipmentId],
  );

  return result.rowCount === 1;
}

export async function findSession(pool, tokenHash) {
  const result = await pool.query(`
    SELECT id
    FROM demo_sessions
    WHERE token_hash = $1 AND expires_at > now()
  `, [tokenHash]);

  return result.rows[0]?.id ?? null;
}

export async function insertSession(pool, tokenHash) {
  await pool.query("INSERT INTO demo_sessions (token_hash) VALUES ($1)", [tokenHash]);
}

export async function reservedHours(pool, sessionId, equipmentId, date) {
  const result = await pool.query(`
    SELECT slot_hour AS hour
    FROM bookings
    WHERE demo_session_id = $1
      AND equipment_id = $2
      AND booking_date = $3
      AND cancelled_at IS NULL
  `, [sessionId, equipmentId, date]);

  return result.rows.map((row) => row.hour);
}

export async function insertBooking(pool, sessionId, equipmentId, date, hour) {
  // The unique index decides which request wins, even across two connections.
  const result = await pool.query(`
    INSERT INTO bookings (demo_session_id, equipment_id, booking_date, slot_hour)
    SELECT id, $2, $3, $4
    FROM demo_sessions
    WHERE id = $1 AND expires_at > now()
    ON CONFLICT (demo_session_id, equipment_id, booking_date, slot_hour)
      WHERE cancelled_at IS NULL
    DO NOTHING
    RETURNING id
  `, [sessionId, equipmentId, date, hour]);

  return result.rows[0] ?? null;
}

export async function listBookings(pool, sessionId, localTime) {
  const result = await pool.query(`
    SELECT bookings.id, equipment.id AS "equipmentId", equipment.name,
      equipment.category, to_char(booking_date, 'YYYY-MM-DD') AS date,
      slot_hour AS hour
    FROM bookings
    JOIN equipment ON equipment.id = bookings.equipment_id
    WHERE demo_session_id = $1
      AND cancelled_at IS NULL
      AND (booking_date, slot_hour) > ($2::date, $3::smallint)
    ORDER BY booking_date, slot_hour, equipment.sort_order
  `, [sessionId, localTime.date, localTime.hour]);

  return result.rows;
}

export async function cancelBooking(pool, sessionId, bookingId, localTime) {
  // COALESCE keeps the original cancellation time when a client retries.
  const result = await pool.query(`
    UPDATE bookings
    SET cancelled_at = COALESCE(cancelled_at, now())
    WHERE id = $1
      AND demo_session_id = $2
      AND (cancelled_at IS NOT NULL OR
        (booking_date, slot_hour) > ($3::date, $4::smallint))
    RETURNING id
  `, [bookingId, sessionId, localTime.date, localTime.hour]);

  return result.rowCount === 1;
}
