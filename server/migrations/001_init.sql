CREATE TABLE users (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email               text NOT NULL UNIQUE,          -- always stored lower-case
  password_hash       text NOT NULL,
  discord_webhook_url text,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,                      -- SHA-256 of the cookie value
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_id_idx ON sessions (user_id);
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);

-- All prices are integers in minor units (cents, haléře).
CREATE TABLE products (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url             text NOT NULL,
  name            text NOT NULL,
  shop            text NOT NULL,
  image_url       text,
  currency        text NOT NULL,
  current_price   bigint NOT NULL,
  previous_price  bigint,                            -- the last price that differed from current_price
  target_price    bigint,
  in_stock        boolean,
  active          boolean NOT NULL DEFAULT true,
  last_checked_at timestamptz NOT NULL DEFAULT now(),
  next_check_at   timestamptz NOT NULL,
  last_error      text,
  failure_count   integer NOT NULL DEFAULT 0,        -- consecutive failures, drives the backoff
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, url)
);
CREATE INDEX products_due_idx ON products (next_check_at) WHERE active;

CREATE TABLE price_points (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  price      bigint NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX price_points_product_idx ON price_points (product_id, checked_at);
