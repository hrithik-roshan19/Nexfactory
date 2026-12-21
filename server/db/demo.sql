-- Keep synthetic data separate from every research and industrial table.
CREATE TABLE IF NOT EXISTS nex_demo_readings (
  id BIGSERIAL PRIMARY KEY,
  machine TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  scenario TEXT NOT NULL,
  sensors JSONB NOT NULL,
  version TEXT NOT NULL,
  anomaly DOUBLE PRECISION NOT NULL CHECK (anomaly BETWEEN 0 AND 1),
  risk INTEGER NOT NULL CHECK (risk BETWEEN 0 AND 100),
  recommendation TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS demo_machine_history ON nex_demo_readings(machine, id DESC);

CREATE TABLE IF NOT EXISTS nex_demo_alerts (
  id BIGSERIAL PRIMARY KEY,
  machine TEXT NOT NULL,
  reading_id BIGINT NOT NULL REFERENCES nex_demo_readings,
  severity TEXT NOT NULL CHECK (severity IN ('Warning', 'Critical')),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS demo_active_alert ON nex_demo_alerts(machine) WHERE resolved_at IS NULL;

CREATE TABLE IF NOT EXISTS nex_demo_tasks (
  id BIGSERIAL PRIMARY KEY,
  alert_id BIGINT NOT NULL UNIQUE REFERENCES nex_demo_alerts,
  action TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS nex_demo_orders (
  id BIGSERIAL PRIMARY KEY,
  task_id BIGINT NOT NULL REFERENCES nex_demo_tasks,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','SCHEDULED','IN_PROGRESS','COMPLETED','CANCELLED')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS demo_order_per_task ON nex_demo_orders(task_id) WHERE status <> 'CANCELLED';
