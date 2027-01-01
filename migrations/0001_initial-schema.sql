-- Up Migration

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text UNIQUE CHECK (phone ~ '^\+91[6-9][0-9]{9}$'),
  google_sub text UNIQUE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  email text CHECK (email = lower(email)),
  email_verified boolean NOT NULL DEFAULT false,
  gender text CHECK (gender IN ('Male', 'Female', 'Other')),
  address jsonb CHECK (jsonb_typeof(address) = 'object'),
  photo_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (phone IS NOT NULL OR google_sub IS NOT NULL),
  CHECK (NOT email_verified OR email IS NOT NULL)
);
-- Not unique: a typed email proves nothing, so several users may have typed the same one.
CREATE INDEX users_email_idx ON users (email);

CREATE TABLE households (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  currency text NOT NULL CHECK (currency IN ('₹', '$', '€', '£')),
  monthly_budget numeric(12, 2) NOT NULL DEFAULT 50000 CHECK (monthly_budget > 0),
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One household per user. One admin and one spouse per household, so at most 2 members.
CREATE TABLE memberships (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  household_id uuid NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin', 'spouse')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (household_id, role)
);

CREATE TABLE household_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  phone text CHECK (phone ~ '^\+91[6-9][0-9]{9}$'),
  email text CHECK (email = lower(email)),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  declined_at timestamptz,
  CHECK (phone IS NOT NULL OR email IS NOT NULL),
  CHECK (accepted_at IS NULL OR declined_at IS NULL)
);
CREATE INDEX household_invites_phone_idx ON household_invites (phone);
CREATE INDEX household_invites_email_idx ON household_invites (email);
CREATE UNIQUE INDEX household_invites_one_open_idx ON household_invites (household_id)
  WHERE accepted_at IS NULL AND declined_at IS NULL;

CREATE TABLE categories (
  household_id uuid NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  id text NOT NULL CHECK (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  icon text NOT NULL CHECK (char_length(icon) BETWEEN 1 AND 40),
  color text NOT NULL CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  budget numeric(12, 2) CHECK (budget > 0),
  position integer NOT NULL,
  rev bigint NOT NULL,
  deleted_at timestamptz,
  PRIMARY KEY (household_id, id)
);
CREATE INDEX categories_sync_idx ON categories (household_id, rev, id);

-- owner_id null means a joint account. Personal accounts go away with their owner.
CREATE TABLE banks (
  household_id uuid NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  id text NOT NULL CHECK (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  owner_id uuid REFERENCES users (id) ON DELETE CASCADE,
  rev bigint NOT NULL,
  deleted_at timestamptz,
  PRIMARY KEY (household_id, id)
);
CREATE INDEX banks_sync_idx ON banks (household_id, rev, id);
CREATE INDEX banks_owner_idx ON banks (owner_id);

CREATE TABLE cards (
  household_id uuid NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  id text NOT NULL CHECK (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  card_type text NOT NULL CHECK (card_type IN ('Credit', 'Debit')),
  owner_id uuid REFERENCES users (id) ON DELETE CASCADE,
  rev bigint NOT NULL,
  deleted_at timestamptz,
  PRIMARY KEY (household_id, id)
);
CREATE INDEX cards_sync_idx ON cards (household_id, rev, id);
CREATE INDEX cards_owner_idx ON cards (owner_id);

-- Category, bank and card have no foreign key: an entry keeps its copied names after they are gone.
CREATE TABLE expenses (
  household_id uuid NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  id text NOT NULL CHECK (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  amount numeric(12, 2) NOT NULL CHECK (amount > 0 AND amount <= 99999999),
  type text NOT NULL CHECK (type IN ('expense', 'income')),
  category_id text NOT NULL,
  category_name text NOT NULL,
  category_icon text NOT NULL,
  category_color text NOT NULL,
  occurred_at timestamptz NOT NULL,
  payment_method text NOT NULL CHECK (payment_method IN ('UPI', 'Cash', 'Card', 'NetBanking')),
  upi_app text CHECK (upi_app IN ('GPay', 'PhonePe', 'Paytm', 'BHIM')),
  bank_id text,
  bank_name text,
  card_id text,
  card_name text,
  note text CHECK (char_length(note) <= 500),
  photo_id text,
  paid_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  rev bigint NOT NULL,
  deleted_at timestamptz,
  PRIMARY KEY (household_id, id),
  CHECK (upi_app IS NULL OR payment_method = 'UPI'),
  CHECK (bank_id IS NULL OR payment_method IN ('UPI', 'NetBanking')),
  CHECK (card_id IS NULL OR payment_method = 'Card')
);
CREATE INDEX expenses_sync_idx ON expenses (household_id, rev, id);
CREATE INDEX expenses_photo_idx ON expenses (household_id, photo_id) WHERE photo_id IS NOT NULL;
CREATE INDEX expenses_paid_by_idx ON expenses (paid_by);

CREATE TABLE payment_defaults (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  bank_id text,
  credit_card_id text,
  debit_card_id text
);

-- The app makes photo ids, so they are unique per household only. The random blob path is the key.
-- A row with household_id null lost its household and waits for the cleanup to delete its file.
CREATE TABLE photos (
  blob_path text PRIMARY KEY,
  id text NOT NULL CHECK (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  household_id uuid REFERENCES households (id) ON DELETE SET NULL,
  uploaded_by uuid REFERENCES users (id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('bill', 'profile')),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  bytes integer NOT NULL CHECK (bytes > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (household_id, id)
);
CREATE INDEX photos_created_idx ON photos (created_at);
CREATE INDEX photos_uploaded_by_idx ON photos (uploaded_by);

CREATE TABLE otp_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL CHECK (phone ~ '^\+91[6-9][0-9]{9}$'),
  code_hash bytea NOT NULL CHECK (octet_length(code_hash) = 32),
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_challenges_phone_idx ON otp_challenges (phone, created_at);
CREATE INDEX otp_challenges_expires_idx ON otp_challenges (expires_at);

CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_expires_idx ON refresh_tokens (expires_at);

CREATE TABLE rate_limits (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count integer NOT NULL CHECK (count > 0),
  PRIMARY KEY (key, window_start)
);
CREATE INDEX rate_limits_window_idx ON rate_limits (window_start);
