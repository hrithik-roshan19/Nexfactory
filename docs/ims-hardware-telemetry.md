# IMS hardware-ready telemetry prototype

The current IMS service remains the vibration inference source. Telemetry ingestion, configured sensor checks, and the existing IMS alert/maintenance tables form one downstream path:

```text
ADXL345 / IMS replay + DS18B20 + INA219 + Hall RPM
  -> POST /api/telemetry
  -> PostgreSQL telemetry row
  -> existing POST /predict/ims for compatible vibration windows
  -> configured multi-sensor risk calculation
  -> ims_alerts / ims_maintenance_tasks
  -> IMS dashboard
```

## Telemetry contract

`POST /api/telemetry` accepts normalized readings. The legacy `/api/v1/telemetry/ingest` route also accepts this body and uses the same handler; existing legacy-shaped requests continue through their existing path.

```json
{
  "machineId": "NXF-001",
  "source": "esp32",
  "simulation": false,
  "dataset": "1st_test",
  "timestamp": "2026-10-04T10:00:00.000Z",
  "vibration": {
    "x": 0.12,
    "y": -0.04,
    "z": 0.98,
    "window": [[0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08]]
  },
  "temperature": { "value": 43.2, "unit": "C" },
  "current": { "value": 2.4, "unit": "A" },
  "voltage": { "value": 24.1, "unit": "V" },
  "rpm": { "value": 1450, "unit": "RPM" }
}
```

`vibration` may contain one ADXL-style `x`, `y`, and `z` sample, a `window` of samples, or both. Each window row must consistently contain 3, 4, or 8 finite channels. Windows with at least 32 samples and exactly 8 channels are sent unchanged to the existing `/predict/ims` endpoint. The API does not pad or reshape other channel counts. Temperature, current, voltage, and RPM readings are required. The response includes the stored telemetry, vibration inference state/result, overall risk, component states, and any created or deduplicated alert.

The abbreviated one-row window in the example is valid telemetry but is too short for IMS inference. Send at least 32 rows to run the existing model.

The current Isolation Forest was trained on eight vibration channels. One ADXL345 supplies three axes, so an ADXL-only sample is stored but cannot be scored by that model. A future hardware installation must provide a calibrated model-compatible 8-channel vibration window or use a separately validated model. The current training and feature extraction remain unchanged.

## Machine limits

No industrial temperature, current, or RPM operating limits are assumed. Limits are stored per machine in `machines.sensor_thresholds` and can be read or replaced through:

- `GET /api/machines/:machineId/sensor-thresholds`
- `PUT /api/machines/:machineId/sensor-thresholds`

Example request:

```json
{
  "thresholds": {
    "temperature": { "warning": 60, "critical": 80 },
    "current": { "baseline": 10, "warningRatio": 1.3, "criticalRatio": 1.8 },
    "rpm": { "min": 1000, "max": 2000, "warningMin": 1200, "warningMax": 1800 },
    "vibration": { "warning": 1, "critical": 2 }
  }
}
```

The values above only demonstrate the shape of the configuration; replace them with limits validated for the target motor and sensor installation. Unconfigured components display `UNCONFIGURED` and do not contribute fabricated risk values. Stall detection reports critical when configured RPM monitoring observes zero RPM.

## Simulator

- `GET /api/simulator/status`
- `POST /api/simulator/start` with `{ "dataset": "1st_test", "speed": 1 }`
- `POST /api/simulator/stop`

Supported datasets are `1st_test`, `2nd_test`, and `3rd_test`; speeds are `1`, `10`, and `100`. The replay reads sequential vibration files from the existing IMS dataset, generates clearly marked synthetic temperature/current/voltage/RPM readings, and passes each observation through the same telemetry ingestion service. Simulator rows use `source = "simulator"` and `simulation = true`; raw IMS files and derived IMS CSVs are not appended or edited.

Configured component scores are combined with a root-sum-square calculation, capped at 100; health is the complement of that score. The first dataset contains eight channels and is model-compatible. The second and third contain four channels, so the simulator stores their sensor observations but reports `incompatible_channels` for the existing vibration model and does not invent the missing channels.
