-- +goose Up
CREATE EXTENSION IF NOT EXISTS timescaledb;

CREATE TABLE session_events (
  time        TIMESTAMPTZ NOT NULL,
  session_id  UUID NOT NULL,
  brand_id    UUID NOT NULL,
  space_id    UUID NOT NULL,
  product_id  TEXT,
  event_type  TEXT NOT NULL,
  value_ms    INTEGER,
  value_float FLOAT,
  value_text  TEXT,
  metadata    JSONB
);
SELECT create_hypertable('session_events', 'time');
CREATE INDEX ON session_events (brand_id, time DESC);
CREATE INDEX ON session_events (space_id, product_id, event_type, time DESC);

CREATE MATERIALIZED VIEW product_dwell_daily
WITH (timescaledb.continuous) AS
SELECT
  time_bucket('1 day', time) AS bucket,
  brand_id, space_id, product_id,
  COUNT(*) AS dwell_count,
  AVG(value_ms) AS avg_dwell_ms,
  MAX(value_ms) AS max_dwell_ms,
  PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY value_ms) AS median_dwell_ms
FROM session_events
WHERE event_type = 'dwell' AND product_id IS NOT NULL
GROUP BY bucket, brand_id, space_id, product_id
WITH NO DATA;

SELECT add_continuous_aggregate_policy('product_dwell_daily',
  start_offset => INTERVAL '3 days',
  end_offset   => INTERVAL '1 hour',
  schedule_interval => INTERVAL '1 hour'
);

CREATE MATERIALIZED VIEW session_counts_daily
WITH (timescaledb.continuous) AS
SELECT
  time_bucket('1 day', time) AS bucket,
  brand_id, space_id,
  COUNT(DISTINCT session_id) AS session_count
FROM session_events
WHERE event_type = 'session_start'
GROUP BY bucket, brand_id, space_id
WITH NO DATA;

-- +goose Down
SELECT remove_continuous_aggregate_policy('product_dwell_daily');
DROP MATERIALIZED VIEW session_counts_daily;
DROP MATERIALIZED VIEW product_dwell_daily;
DROP INDEX session_events_space_id_product_id_event_type_time_idx;
DROP INDEX session_events_brand_id_time_idx;
DROP TABLE session_events;
