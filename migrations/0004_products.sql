-- +goose Up
CREATE TABLE products (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id   UUID NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  space_id   UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  slug       TEXT NOT NULL,
  name       TEXT NOT NULL,
  config     JSONB NOT NULL DEFAULT '{}',
  status     TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(space_id, slug)
);
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
CREATE POLICY products_brand_isolation ON products
  USING (brand_id = current_setting('app.current_brand_id')::UUID);
CREATE INDEX products_space_id ON products(space_id);

-- +goose Down
DROP INDEX products_space_id;
DROP POLICY products_brand_isolation ON products;
ALTER TABLE products DISABLE ROW LEVEL SECURITY;
DROP TABLE products;
