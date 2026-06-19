-- +goose Up
CREATE TABLE assets (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id     UUID NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  product_id   UUID REFERENCES products(id) ON DELETE SET NULL,
  filename     TEXT NOT NULL,
  r2_key       TEXT NOT NULL,
  r2_key_lod0  TEXT,
  r2_key_lod1  TEXT,
  r2_key_lod2  TEXT,
  status       TEXT NOT NULL DEFAULT 'processing',
  size_bytes   BIGINT,
  error_msg    TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE assets ENABLE ROW LEVEL SECURITY;
CREATE POLICY assets_brand_isolation ON assets
  USING (brand_id = current_setting('app.current_brand_id')::UUID);

-- +goose Down
DROP POLICY assets_brand_isolation ON assets;
ALTER TABLE assets DISABLE ROW LEVEL SECURITY;
DROP TABLE assets;
