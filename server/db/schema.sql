CREATE TABLE IF NOT EXISTS machines (
  id BIGSERIAL PRIMARY KEY,
  device_uuid TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  location TEXT NOT NULL,
  status TEXT NOT NULL,
  sensor_thresholds JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS telemetry (
  id BIGSERIAL PRIMARY KEY,
  device_uuid TEXT NOT NULL,
  vibration_rms DOUBLE PRECISION,
  temperature_celsius DOUBLE PRECISION,
  current_amps DOUBLE PRECISION,
  rpm DOUBLE PRECISION,
  voltage_volts DOUBLE PRECISION,
  source TEXT,
  simulation BOOLEAN NOT NULL DEFAULT FALSE,
  dataset TEXT,
  sensor_payload JSONB,
  ims_prediction JSONB,
  inference_status TEXT,
  inference_message TEXT,
  component_results JSONB,
  overall_risk_score DOUBLE PRECISION,
  overall_health_index DOUBLE PRECISION,
  overall_risk_level TEXT,
  data_source TEXT NOT NULL DEFAULT 'production',
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS predictions (
  id BIGSERIAL PRIMARY KEY,
  device_uuid TEXT NOT NULL,
  health_score INTEGER NOT NULL,
  risk_score INTEGER NOT NULL,
  status TEXT NOT NULL,
  rul_days DOUBLE PRECISION NOT NULL,
  failure_probability INTEGER NOT NULL,
  primary_reason TEXT NOT NULL,
  recommendation TEXT NOT NULL,
  model_name TEXT,
  model_version TEXT,
  trained_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS maintenance_events (
  id BIGSERIAL PRIMARY KEY,
  device_uuid TEXT NOT NULL,
  event_type TEXT NOT NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS maintenance_work_orders (
  id BIGSERIAL PRIMARY KEY,
  device_uuid TEXT NOT NULL,
  prediction_id BIGINT,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
  recommended_action TEXT,
  estimated_downtime_hours DOUBLE PRECISION,
  estimated_cost_rupees NUMERIC(12, 2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  scheduled_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  completed_notes TEXT,
  assigned_to TEXT
);

CREATE TABLE IF NOT EXISTS ims_alerts (
  id BIGSERIAL PRIMARY KEY,
  dataset TEXT NOT NULL,
  observation_timestamp TIMESTAMP WITHOUT TIME ZONE NOT NULL,
  observed_at TIMESTAMPTZ,
  risk_score DOUBLE PRECISION NOT NULL,
  risk_level TEXT NOT NULL CHECK (risk_level IN ('HIGH', 'CRITICAL')),
  health_index DOUBLE PRECISION NOT NULL,
  anomaly_score DOUBLE PRECISION NOT NULL,
  recommended_action TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  acknowledged_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  resolution_notes TEXT,
  source TEXT,
  machine_id TEXT,
  components JSONB,
  UNIQUE (dataset, observation_timestamp)
);

CREATE TABLE IF NOT EXISTS ims_maintenance_tasks (
  id BIGSERIAL PRIMARY KEY,
  alert_id BIGINT NOT NULL UNIQUE REFERENCES ims_alerts(id) ON DELETE CASCADE,
  machine TEXT NOT NULL,
  issue TEXT NOT NULL,
  recommended_action TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('HIGH', 'CRITICAL')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
  resolution_notes TEXT,
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS telemetry_device_uuid_idx ON telemetry (device_uuid);
CREATE INDEX IF NOT EXISTS telemetry_timestamp_idx ON telemetry (timestamp DESC);
ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS data_source TEXT NOT NULL DEFAULT 'production';
ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS voltage_volts DOUBLE PRECISION;
ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS source TEXT;
ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS simulation BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS dataset TEXT;
ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS sensor_payload JSONB;
ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS ims_prediction JSONB;
ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS inference_status TEXT;
ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS inference_message TEXT;
ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS component_results JSONB;
ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS overall_risk_score DOUBLE PRECISION;
ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS overall_health_index DOUBLE PRECISION;
ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS overall_risk_level TEXT;
ALTER TABLE machines ADD COLUMN IF NOT EXISTS sensor_thresholds JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE ims_alerts ADD COLUMN IF NOT EXISTS source TEXT;
ALTER TABLE ims_alerts ADD COLUMN IF NOT EXISTS machine_id TEXT;
ALTER TABLE ims_alerts ADD COLUMN IF NOT EXISTS components JSONB;
ALTER TABLE ims_alerts ADD COLUMN IF NOT EXISTS observed_at TIMESTAMPTZ;
ALTER TABLE ims_alerts ALTER COLUMN anomaly_score DROP NOT NULL;
UPDATE ims_alerts
SET observed_at = observation_timestamp AT TIME ZONE 'UTC'
WHERE machine_id IS NOT NULL AND observed_at IS NULL;
CREATE INDEX IF NOT EXISTS telemetry_data_source_idx ON telemetry (data_source);
CREATE INDEX IF NOT EXISTS telemetry_device_timestamp_idx ON telemetry (device_uuid, timestamp DESC);
CREATE INDEX IF NOT EXISTS telemetry_simulation_timestamp_idx ON telemetry (simulation, timestamp DESC);
CREATE INDEX IF NOT EXISTS predictions_device_uuid_idx ON predictions (device_uuid);
CREATE INDEX IF NOT EXISTS predictions_created_at_idx ON predictions (created_at DESC);
ALTER TABLE predictions ADD COLUMN IF NOT EXISTS model_name TEXT;
ALTER TABLE predictions ADD COLUMN IF NOT EXISTS model_version TEXT;
ALTER TABLE predictions ADD COLUMN IF NOT EXISTS trained_at TIMESTAMPTZ;
ALTER TABLE predictions ADD COLUMN IF NOT EXISTS rul_confidence TEXT;
ALTER TABLE predictions ADD COLUMN IF NOT EXISTS degradation_rate DOUBLE PRECISION;
ALTER TABLE predictions ADD COLUMN IF NOT EXISTS rul_method TEXT;
CREATE INDEX IF NOT EXISTS maintenance_events_device_uuid_idx ON maintenance_events (device_uuid);
CREATE INDEX IF NOT EXISTS maintenance_events_created_at_idx ON maintenance_events (created_at DESC);
CREATE INDEX IF NOT EXISTS maintenance_work_orders_device_idx ON maintenance_work_orders (device_uuid);
CREATE INDEX IF NOT EXISTS maintenance_work_orders_prediction_idx ON maintenance_work_orders (prediction_id);
CREATE INDEX IF NOT EXISTS maintenance_work_orders_status_idx ON maintenance_work_orders (status);
CREATE INDEX IF NOT EXISTS maintenance_work_orders_created_at_idx ON maintenance_work_orders (created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS maintenance_work_orders_active_device_idx
  ON maintenance_work_orders (device_uuid)
  WHERE status IN ('OPEN', 'SCHEDULED', 'IN_PROGRESS');
CREATE INDEX IF NOT EXISTS ims_alerts_status_timestamp_idx ON ims_alerts (status, observation_timestamp DESC);
CREATE INDEX IF NOT EXISTS ims_alerts_dataset_idx ON ims_alerts (dataset, observation_timestamp DESC);
CREATE INDEX IF NOT EXISTS ims_maintenance_tasks_status_created_idx ON ims_maintenance_tasks (status, created_at DESC);
