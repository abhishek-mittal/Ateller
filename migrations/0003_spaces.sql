-- +goose Up
CREATE TABLE spaces (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id     UUID NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  slug         TEXT NOT NULL,
  name         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft',
  mood         TEXT NOT NULL DEFAULT 'evening-boutique',
  config       JSONB NOT NULL DEFAULT '{}',
  published_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(brand_id, slug)
);
ALTER TABLE spaces ENABLE ROW LEVEL SECURITY;
CREATE POLICY spaces_brand_isolation ON spaces
  USING (brand_id = current_setting('app.current_brand_id')::UUID);
CREATE INDEX spaces_brand_id ON spaces(brand_id);
CREATE INDEX spaces_status ON spaces(status) WHERE status = 'published';

-- +goose Down
DROP INDEX spaces_status;
DROP INDEX spaces_brand_id;
DROP POLICY spaces_brand_isolation ON spaces;
ALTER TABLE spaces DISABLE ROW LEVEL SECURITY;
DROP TABLE spaces;
