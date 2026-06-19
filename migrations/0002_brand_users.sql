-- +goose Up
CREATE TABLE brand_users (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id   UUID NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  email      TEXT UNIQUE NOT NULL,
  password   TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'admin',
  last_login TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX brand_users_brand_id ON brand_users(brand_id);

-- +goose Down
DROP INDEX brand_users_brand_id;
DROP TABLE brand_users;
