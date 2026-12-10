CREATE TABLE equipment (
  id text PRIMARY KEY,
  name text NOT NULL,
  category text NOT NULL,
  description text NOT NULL,
  sort_order smallint NOT NULL
);

CREATE TABLE demo_sessions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_hash text NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  CHECK (expires_at > created_at)
);

CREATE INDEX demo_sessions_by_expiry ON demo_sessions (expires_at);

CREATE TABLE bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  demo_session_id bigint NOT NULL REFERENCES demo_sessions (id) ON DELETE CASCADE,
  equipment_id text NOT NULL REFERENCES equipment (id),
  booking_date date NOT NULL,
  slot_hour smallint NOT NULL CHECK (slot_hour BETWEEN 10 AND 17),
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  CHECK (cancelled_at >= created_at)
);

-- A cancelled row stays in history, but its slot becomes available again.
CREATE UNIQUE INDEX bookings_one_active_slot
  ON bookings (demo_session_id, equipment_id, booking_date, slot_hour)
  WHERE cancelled_at IS NULL;

-- Supports the booking list and deletion of all rows for an expired session.
CREATE INDEX bookings_by_session_and_date
  ON bookings (demo_session_id, booking_date, slot_hour);
