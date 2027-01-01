-- Up Migration

-- Login is username and password. Phone is an optional profile field, no longer a login.
DROP TABLE otp_challenges;

ALTER TABLE users
  DROP COLUMN google_sub,
  DROP CONSTRAINT users_phone_key,
  ADD COLUMN username text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9][a-z0-9._]{2,29}$'),
  ADD COLUMN password_hash text NOT NULL,
  ALTER COLUMN email SET NOT NULL;

-- Only a confirmed email is unique. Otherwise anyone could block somebody else's address by typing it.
CREATE UNIQUE INDEX users_verified_email_idx ON users (email) WHERE email_verified;

-- Invites go out by email. The link holds the token, the database only its hash.
ALTER TABLE household_invites
  DROP COLUMN phone,
  ALTER COLUMN email SET NOT NULL,
  ADD COLUMN token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32);

CREATE TABLE email_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose text NOT NULL CHECK (purpose IN ('verify', 'reset')),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  email text NOT NULL,
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_tokens_user_idx ON email_tokens (user_id, purpose);
CREATE INDEX email_tokens_expires_idx ON email_tokens (expires_at);

-- A try that turned out to be fine is given back, so a count can return to 0.
ALTER TABLE rate_limits
  DROP CONSTRAINT rate_limits_count_check,
  ADD CONSTRAINT rate_limits_count_check CHECK (count >= 0);
