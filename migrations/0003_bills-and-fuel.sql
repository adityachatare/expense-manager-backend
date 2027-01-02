-- Up Migration

-- Shared by the household. Fuel entries copy the name, so they stay complete after a deletion.
CREATE TABLE vehicles (
  household_id uuid NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  id text NOT NULL CHECK (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  vehicle_type text NOT NULL CHECK (vehicle_type IN ('car', 'twoWheeler', 'other')),
  fuel_type text NOT NULL CHECK (fuel_type IN ('petrol', 'diesel', 'cng')),
  number_plate text CHECK (char_length(number_plate) BETWEEN 1 AND 15),
  rev bigint NOT NULL,
  deleted_at timestamptz,
  PRIMARY KEY (household_id, id)
);
CREATE INDEX vehicles_sync_idx ON vehicles (household_id, rev, id);

ALTER TABLE expenses
  ADD COLUMN bill jsonb CHECK (jsonb_typeof(bill) = 'object'),
  ADD COLUMN fuel jsonb CHECK (jsonb_typeof(fuel) = 'object'),
  ADD CONSTRAINT expenses_details_check CHECK (
    (bill IS NULL OR fuel IS NULL)
    AND (type = 'expense' OR (bill IS NULL AND fuel IS NULL))
  );
