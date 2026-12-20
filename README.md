<div align="center">

# NexFactory AI · PredictIQ

### AI-Powered Predictive Maintenance for Smart Manufacturing

**Monitor machine health · Detect anomalies · Prioritize maintenance**

![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![Express](https://img.shields.io/badge/Node.js-Express-339933?logo=node.js&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Database-4169E1?logo=postgresql&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.11-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-ML_Service-009688?logo=fastapi&logoColor=white)
![ML](https://img.shields.io/badge/ML-Isolation_Forest-F7931E?logo=scikitlearn&logoColor=white)

**PERN Stack · Machine Learning · Industrial IoT Simulation · Maintenance Automation**

[Architecture](#system-architecture) · [Features](#key-features) · [ML Pipeline](#dataset-and-machine-learning) · [Installation](#getting-started) · [API](#api-reference)

</div>

---

## Overview

NexFactory AI (PredictIQ) is an end-to-end industrial predictive-maintenance prototype designed for smart manufacturing facilities and MSMEs. It connects machine telemetry, anomaly detection, health and risk assessment, Remaining Useful Life (RUL) estimation and maintenance management in a unified dashboard.

It evolves the original NexFactory application into a persistent full-stack platform using React, Express, PostgreSQL and a separate Python/FastAPI ML service. The application supports software-only demonstrations using synthetic multi-sensor telemetry and replay of real historical IMS bearing vibration recordings.

> **Project status:** Software prototype with a hardware-ready ingestion interface. Physical sensors and ESP32 hardware have not yet been deployed or tested. The system is not a certified industrial failure prediction or safety system.

## Problem statement

Traditional corrective maintenance responds after equipment fails, while fixed-schedule preventive maintenance may miss developing problems or replace healthy components unnecessarily.

NexFactory aims to address:

- Unexpected equipment degradation and unplanned downtime.
- Limited visibility into machine operating conditions.
- Disconnected sensor measurements, anomaly analysis and maintenance activities.
- The difficulty of demonstrating Industrial IoT without physical hardware.

The platform converts observations into explainable risk indicators and actionable maintenance tasks. Downtime savings and cost estimates in the demo are illustrative, not measured production outcomes.

## Key features

| Module | Capability |
| --- | --- |
| Fleet overview | Health score, risk score, machine status, telemetry and estimated downtime exposure |
| Persistent telemetry | Validated readings and prediction history stored in PostgreSQL |
| ML inference | Isolation Forest anomaly detection served through FastAPI |
| Real research data | Historical IMS bearing vibration analytics and compatible raw-window inference |
| IoT simulator | Synthetic motor telemetry and timestamp-ordered IMS replay with 1x, 10x and 100x speeds |
| Multi-sensor risk | Configurable limits for temperature, current, RPM and other supported readings |
| Historical RUL | Degradation trend, bounded remaining life estimate and confidence |
| Automated alerts | HIGH/CRITICAL observations linked to maintenance actions |
| Maintenance management | Work orders, linked IMS tasks, status transitions and history |
| Dashboard | Fleet health, IMS trends, live inference, simulator controls and workflow panels |
| Resilience | Statistical fallback when the legacy multi-sensor ML service is unavailable |

## System architecture

The system separates data acquisition, application services, ML inference, storage and visualization. Historical research analytics are kept separate from live simulated telemetry.

```mermaid
flowchart TB
    subgraph Sources["Data acquisition"]
        SYN["Synthetic motor telemetry"]
        REPLAY["Historical IMS vibration replay"]
        HW["Future ESP32 + physical sensors"]
    end
    subgraph Backend["Application layer · Express :5000"]
        ING["Telemetry REST API"]
        VALID["Validation and source identification"]
        ROUTE["Prediction routing"]
        FALLBACK["Legacy statistical fallback"]
        RISK["Multi-sensor risk and health engine"]
        RUL["Historical RUL estimator"]
        ALERT["Alert and maintenance workflow"]
        READ["Dashboard REST APIs"]
    end
    subgraph Intelligence["ML service · FastAPI :8000"]
        LEGACY["Synthetic-trained telemetry model"]
        IMS["IMS vibration Isolation Forest"]
        ART[("Saved model artifacts")]
    end
    subgraph Storage["Data layer"]
        DB[("PostgreSQL: telemetry, predictions, machines, alerts and tasks")]
        HIST[("Historical IMS risk CSV")]
    end
    subgraph Client["React dashboard · Vite :3000"]
        FLEET["Fleet and machine health"]
        DASH["IMS analytics and simulator controls"]
        TASK["Alerts and maintenance"]
    end
    SYN --> ING
    REPLAY --> ING
    HW -. "Planned" .-> ING
    ING --> VALID --> ROUTE
    VALID --> DB
    ROUTE --> LEGACY
    ROUTE -->|"Compatible 8-channel window"| IMS
    ROUTE -->|"Legacy ML unavailable"| FALLBACK
    ART --> LEGACY
    ART --> IMS
    LEGACY --> RISK
    IMS --> RISK
    FALLBACK --> RISK
    VALID -->|"Configured sensor limits"| RISK
    RISK --> RUL
    DB --> RUL
    RUL --> DB
    RISK --> ALERT --> DB
    DB --> READ
    HIST --> READ
    READ --> FLEET
    READ --> DASH
    READ --> TASK
    DASH -->|"Start / stop"| REPLAY
    TASK -->|"Operator actions"| ALERT
```

### Architecture responsibilities

| Layer | Technology | Responsibility |
| --- | --- | --- |
| Presentation | React, Vite, Tailwind CSS, Recharts | Visualization and operator interaction |
| Application | Node.js, Express | REST routing, validation, persistence and orchestration |
| Intelligence | Python, FastAPI, scikit-learn | Feature extraction and anomaly inference |
| Data | PostgreSQL | Durable machine, telemetry, prediction and maintenance records |
| Offline analytics | NumPy, pandas, CSV | IMS feature extraction, historical degradation and risk analysis |
| Acquisition | JavaScript simulator and IMS replay | Software-based timestamped telemetry |
| Future embedded layer | ESP32 and sensors | Physical measurements over Wi-Fi |

## End-to-end system workflow

```mermaid
sequenceDiagram
    participant S as Sensor simulator
    participant E as Express ingestion
    participant D as PostgreSQL
    participant M as FastAPI ML
    participant R as Risk and maintenance services
    participant UI as React dashboard
    S->>E: Timestamped telemetry and source
    E->>E: Validate readings and channel layout
    E->>D: Persist telemetry with simulation metadata
    alt Compatible IMS vibration window
        E->>M: POST /predict/ims
        M->>M: Extract features and run saved model
        M-->>E: Anomaly result and score
    else Legacy multi-sensor telemetry
        E->>M: POST /predict
        M-->>E: Prediction or service error
        Note over E: Statistical fallback if needed
    else Unsupported IMS channel layout
        Note over E: Report incompatibility; no invented ML output
    end
    E->>R: Available prediction and sensor readings
    R->>R: Calculate available risk and health
    R->>D: Persist prediction metadata
    opt HIGH or CRITICAL
        R->>D: Create or reuse alert / maintenance work order
    end
    UI->>E: Fetch latest records and workflow state
    E->>D: Query persisted data
    E-->>UI: Results with source metadata
```

## Technology stack

| Category | Technology |
| --- | --- |
| Frontend | React 18, Vite, Tailwind CSS, Recharts, Lucide React |
| Backend | Node.js, Express, REST API |
| Database | PostgreSQL |
| Machine learning | Python 3.11, scikit-learn, Isolation Forest, StandardScaler, joblib |
| Data processing | NumPy, pandas |
| Model serving | FastAPI, Uvicorn |
| Development | npm, Git, GitHub, VS Code |
| Planned hardware | ESP32, ADXL345, DS18B20, INA219, Hall-effect RPM sensor |

## Dataset and machine learning

### IMS Bearing Dataset

The IMS Bearing Dataset contains real research vibration recordings from bearing run-to-failure experiments. NexFactory processes these timestamped recordings separately from synthetic motor measurements.

Dataset source: [NASA Prognostics Center of Excellence data repository](https://www.nasa.gov/intelligent-systems-division/discovery-and-systems-health/pcoe/pcoe-data-set-repository/) — look for IMS Bearing Data.

| Experiment | Extracted recordings | Channels |
| --- | ---: | ---: |
| 1st_test | 2,156 | 8 |
| 2nd_test | 984 | 4 |
| 3rd_test | 6,324 | 4 |
| **Total** | **9,464** | Mixed |

The extracted feature table contains 9,464 valid timestamps, with 20,480 samples per channel per recording. The combined historical period spans October 2003 to April 2004.

### Offline ML pipeline

```mermaid
flowchart LR
    RAW["IMS raw vibration recordings"] --> EX["Parse files and timestamps"]
    EX --> FEAT["Extract per-channel features"]
    FEAT --> CSV[("ims_features.csv")]
    CSV --> SPLIT["Chronological split"]
    SPLIT --> PRE["Training preprocessing"]
    PRE --> TRAIN["Isolation Forest training"]
    TRAIN --> ART[("Model, scaler, metadata")]
    SPLIT --> EVAL["Held-out evaluation"]
    ART --> EVAL
    ART --> LIVE["FastAPI inference"]
    ART --> PRED["Historical predictions"]
    CSV --> PRED
    PRED --> DEG["Degradation analysis"]
    DEG --> RISK["Risk analysis"]
    RISK --> DASH["Historical IMS dashboard"]
```

Seven statistical features are extracted per vibration channel:

- Mean and standard deviation.
- Root mean square (RMS).
- Absolute peak and peak-to-peak amplitude.
- Kurtosis and crest factor.

An eight-channel recording produces 56 features.

### Reported IMS model configuration

| Parameter | Value |
| --- | --- |
| Algorithm | Isolation Forest |
| Estimators | 300 |
| Random state | 42 |
| Contamination | auto |
| Feature count | 56 |
| Total observations | 9,464 |
| Training observations | 7,571 |
| Testing observations | 1,893 |
| Split | Chronological, approximately 80:20 |
| Preprocessing | StandardScaler; preserve saved feature order and missing-value policy |
| Model | IMS/models/ims_isolation_forest.joblib |
| Scaler | IMS/models/ims_scaler.joblib |
| Metadata | IMS/models/ims_model_metadata.json |

The training report recorded 708 training anomalies and 87 testing anomalies. A later full-dataset inference run flagged 7,940 of 9,464 observations, including every four-channel experiment observation. This discrepancy needs investigation; it is not evidence of high accuracy. No validated accuracy, precision, recall or guaranteed failure lead time is claimed.

### Two separate model paths

| Model | Inputs | Training source |
| --- | --- | --- |
| Legacy multi-sensor Isolation Forest | Vibration RMS, temperature, current, RPM and baseline-derived features | Synthetic demo telemetry |
| IMS vibration Isolation Forest | Eight-channel raw vibration window converted to 56 features | IMS bearing research recordings |

The existing IMS model cannot directly score the four-channel second and third experiments or the three axes of an ADXL345. The software explicitly reports incompatible channel layouts rather than inventing missing channels. Temperature, current and RPM are evaluated by configured sensor-risk rules; they were not measured by the IMS vibration dataset and are not model inputs for its 56-feature artifact.

### Data provenance

- **Historical IMS:** real research vibration recordings and offline derived analytics.
- **IMS replay:** historical recordings replayed through live ingestion, explicitly marked as simulation.
- **Synthetic demo telemetry:** generated multi-sensor observations used for software testing.
- **Physical sensor telemetry:** planned future source; not yet collected.

Historical files are not overwritten by live replay. Source metadata distinguishes simulated observations from physical data.

## Risk, RUL and maintenance intelligence

### Risk and health engine

Available model outputs and machine-specific sensor thresholds contribute to risk assessment. The multi-sensor engine uses a capped root-sum-square combination of component risks. Risk and health values are decision-support scores, not calibrated failure probabilities. Missing thresholds are reported as UNCONFIGURED instead of assigning arbitrary operating limits.

### Remaining Useful Life

The historical RUL estimator uses regression over timestamped health scores:

| Parameter | Reported setting |
| --- | --- |
| Critical health threshold | 20 |
| Minimum observations | 5 |
| Minimum useful history span | 1 day |
| Bounded RUL | 0.5–365 days |
| Additional metadata | Confidence, degradation rate and method |

Short or insufficient histories receive low-confidence estimates. RUL is an experimental degradation estimator, not a guaranteed equipment failure date.

### Automated maintenance workflow

```mermaid
flowchart TD
    OBS["New observation"] --> RISK["Evaluate available risk"]
    RISK --> LEVEL{"Risk level"}
    LEVEL -->|"LOW / MEDIUM"| MON["Continue monitoring"]
    LEVEL -->|"HIGH / CRITICAL"| DETECT["Look up existing alert"]
    DETECT --> EXISTS{"Already recorded?"}
    EXISTS -->|Yes| KEEP["Reuse alert"]
    EXISTS -->|No| NEW["Create alert"]
    KEEP --> ACK["Acknowledge alert"]
    NEW --> ACK
    ACK --> TASK["Create linked maintenance task"]
    TASK --> WORK["Start maintenance"]
    WORK --> DONE["Complete with resolution notes"]
    DONE --> CLOSE["Resolve linked alert"]
    CLOSE --> HIST["Retain maintenance history"]
```

The original legacy fleet work-order flow supports OPEN → SCHEDULED → IN_PROGRESS → COMPLETED. The IMS workflow separately links persisted alerts to maintenance tasks. Duplicate observations do not generate duplicate alerts. Completing a linked task resolves its alert.

## Hardware-ready IoT architecture

NexFactory can currently run without physical devices. The following is the planned prototype hardware integration.

```mermaid
flowchart TB
    MOTOR["Low-voltage DC motor or fan test rig"]
    MOTOR --> VIB["ADXL345 · 3-axis acceleration"]
    MOTOR --> TEMP["DS18B20 · temperature"]
    MOTOR --> CUR["INA219 · DC current and voltage"]
    MOTOR --> RPM["Hall A3144 + magnet · RPM pulses"]
    VIB --> ESP["ESP32"]
    TEMP --> ESP
    CUR --> ESP
    RPM --> ESP
    ESP -->|"Planned Wi-Fi / HTTP"| API["Express POST /api/telemetry"]
    SIM["Software simulator · available now"] --> API
    API --> DB[("PostgreSQL")]
    API --> COMP{"IMS model compatible?"}
    COMP -->|"Valid 8 channels"| ML["IMS Isolation Forest"]
    COMP -->|"3 or 4 channels"| UNSUP["Report unsupported layout"]
    ML --> RISK["Risk and health assessment"]
    UNSUP --> RISK
    API -->|"Configured sensor thresholds"| RISK
    RISK --> ALERT["Alert and maintenance"]
    RISK --> DASH["Dashboard"]
```

| Planned hardware | Role |
| --- | --- |
| ESP32 development board | Read sensors, timestamp observations and send telemetry via Wi-Fi |
| ADXL345 | Measure acceleration for vibration analysis |
| DS18B20 | Monitor motor surface temperature |
| INA219 | Measure DC current and voltage within the chosen module's ratings |
| A3144 Hall sensor and magnet | Count rotation pulses and derive RPM |
| Small DC motor or fan | Controlled low-voltage demonstration equipment |
| Compatible power supply, mounting and connectors | Support a stable bench prototype |

A physical implementation requires calibration, validated sampling and a model compatible with the actual sensor channels, as well as device authentication. This conceptual diagram is not a wiring guide. Do not connect the prototype to industrial mains equipment.

## Database architecture

Conceptual ER diagram of the reported PostgreSQL entities (not a literal SQL migration or assertion of every foreign-key constraint).

```mermaid
erDiagram
    MACHINES ||--o{ TELEMETRY : produces
    MACHINES ||--o{ PREDICTIONS : evaluated_by
    MACHINES ||--o{ MAINTENANCE_WORK_ORDERS : requires
    IMS_ALERTS ||--o{ IMS_MAINTENANCE_TASKS : links

    MACHINES {
        string device_uuid
        string name
        string location
    }
    TELEMETRY {
        string device_uuid
        datetime timestamp
        float vibration_rms
        float temperature
        float current_amps
        float rpm
        string source
        boolean simulation
    }
    PREDICTIONS {
        string device_uuid
        float health_score
        float risk_score
        float rul_days
        string model_name
        string model_version
        datetime created_at
    }
    MAINTENANCE_WORK_ORDERS {
        string device_uuid
        string priority
        string status
    }
    IMS_ALERTS {
        string dataset
        datetime observation_timestamp
        string risk_level
        string status
    }
    IMS_MAINTENANCE_TASKS {
        string status
        string resolution_notes
    }
```

Telemetry and predictions are durable across service restarts. Simulation provenance is retained alongside new records; historical IMS analytics remain a separate read path.

## Repository structure

Key paths from the upgraded local implementation (abbreviated):

```text
NexFactory/
├── src/
│   ├── components/
│   │   ├── ImsRiskDashboard.jsx
│   │   ├── ImsMachineHealthPanel.jsx
│   │   ├── ImsMaintenanceWorkflow.jsx
│   │   └── Sidebar.jsx
│   ├── services/
│   │   ├── imsApi.js
│   │   └── telemetryApi.js
│   └── App.jsx
├── server/
│   ├── index.js
│   ├── aiEngine.js
│   ├── mlService.js
│   ├── rulEngine.js
│   ├── maintenanceService.js
│   ├── iotSimulator.js
│   ├── db/
│   │   ├── connection.js
│   │   ├── schema.sql
│   │   ├── init.js
│   │   └── seed.js
│   ├── routes/
│   │   ├── telemetryRoutes.js
│   │   ├── simulatorRoutes.js
│   │   └── imsWorkflowRoutes.js
│   └── services/
│       ├── telemetryService.js
│       ├── multiSensorRiskService.js
│       ├── imsDatasetSource.js
│       ├── imsSimulator.js
│       └── imsWorkflowService.js
├── ml-service/
│   ├── app.py
│   ├── model.py
│   ├── features.py
│   ├── train.py
│   ├── requirements.txt
│   └── models/                 # Generated locally
├── IMS/
│   ├── extract_ims_features.py
│   ├── train_ims_model.py
│   ├── test_ims_model.py
│   ├── analyze_ims_degradation.py
│   ├── build_ims_risk_analysis.py
│   ├── extracted/              # Raw research data; local only
│   └── models/                 # Generated artifacts
├── docs/
│   └── ims-hardware-telemetry.md
├── .env.example
├── .gitignore
├── package.json
└── README.md
```

## Getting started

These instructions target the upgraded local implementation. Confirm the current package scripts with `npm run` and consult `.env.example` before running setup. The older upstream repository does not contain all the upgraded modules.

### 1. Prerequisites

- Recent Node.js with native --env-file support (Node 22/24 LTS recommended, subject to dependency compatibility).
- npm and Git.
- Python 3.11.
- PostgreSQL server and psql client.
- 7-Zip or another compatible archive extractor for IMS data.
- Several gigabytes of disk space for the optional extracted raw recordings.

### 2. Clone and install

Once the upgraded source has been pushed to the GitHub repository:

```powershell
git clone https://github.com/hrithik-roshan19/Nexfactory.git
cd Nexfactory
npm install
npm run
```

For an existing Windows checkout, use its project directory instead.

### 3. Configure PostgreSQL

Start PostgreSQL and create a development database once:

```powershell
psql -U postgres
```

```sql
CREATE DATABASE nexfactory;
```

Exit psql with `\q`. From the project root:

```powershell
Copy-Item .env.example .env
```

Set the local database connection in .env:

```dotenv
DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/nexfactory
PORT=5000
```

URL-encode special characters in the password. Use the ML service URL and any additional environment variables defined in the checked-out .env.example. Never commit real secrets.

Run the reported schema initialization command:

```powershell
npm run db
```

Check whether demo seeding is a separate script in your revision. Do not reset an existing database merely to start the project.

### 4. Install the ML service

From the project root in PowerShell:

```powershell
py -3.11 -m venv ml-service/.venv
.\ml-service\.venv\Scripts\python.exe -m pip install -r ml-service/requirements.txt
```

Use the same virtual environment for training and inference. The previously reported environment used scikit-learn 1.7.2, NumPy 2.2.6, pandas 2.2.3 and FastAPI 0.115.6; follow the current requirements file.

If the legacy synthetic model is missing, first populate sufficient explicitly labeled demo telemetry using the repository's generation script, then run:

```powershell
.\ml-service\.venv\Scripts\python.exe ml-service/train.py
```

The trainer requires PostgreSQL access and sufficient valid training data. Do not fabricate model artifacts to bypass its checks.

### 5. Prepare real IMS data

Download the IMS Bearing Dataset and extract each archive into:

```text
IMS/extracted/1st_test/
IMS/extracted/2nd_test/
IMS/extracted/3rd_test/
```

The extractor discovers timestamp-named files recursively. The third archive may contain an inner folder named 4th_test; retain the outer experiment identity. Review any hardcoded script paths before execution.

If regenerating artifacts intentionally in a clean workspace:

```powershell
cd IMS
..\ml-service\.venv\Scripts\python.exe extract_ims_features.py
..\ml-service\.venv\Scripts\python.exe train_ims_model.py
..\ml-service\.venv\Scripts\python.exe test_ims_model.py
..\ml-service\.venv\Scripts\python.exe analyze_ims_degradation.py
..\ml-service\.venv\Scripts\python.exe build_ims_risk_analysis.py
cd ..
```

Required generated outputs include ims_features.csv, ims_predictions.csv, ims_degradation_analysis.csv, ims_risk_analysis.csv and IMS model/scaler/metadata artifacts. Restore verified artifacts when reproducing the existing demo. Do not retrain the saved model or overwrite historical analytics just to launch the application.

### 6. Start the three services

Run from the project root in three separate terminals.

**Terminal 1 — FastAPI ML service**

```powershell
.\ml-service\.venv\Scripts\python.exe -m uvicorn app:app --app-dir ml-service --host 127.0.0.1 --port 8000
```

**Terminal 2 — Express backend**

```powershell
npm run server
```

**Terminal 3 — React frontend**

```powershell
npm run dev -- --host 127.0.0.1 --port 3000 --strictPort
```

| Service | Local address |
| --- | --- |
| React dashboard | http://localhost:3000 |
| Express API | http://localhost:5000 |
| FastAPI ML | http://127.0.0.1:8000 |
| FastAPI Swagger | http://127.0.0.1:8000/docs |
| PostgreSQL | localhost:5432 (default) |

Verify services:

```powershell
Invoke-RestMethod http://localhost:5000/api/health
Invoke-RestMethod http://127.0.0.1:8000/health
Invoke-RestMethod http://localhost:5000/api/ims/health
Invoke-RestMethod http://localhost:5000/api/overview
```

## Running the simulators

### Synthetic motor telemetry

With Express and the ML service running:

```powershell
$env:IOT_SIMULATOR_INTERVAL_MS="5000"
npm run iot:simulate
```

The demo monitors CM-03 (conveyor motor) and CNC-01 (CNC mill). CM-03 advances through simulated degradation while CNC-01 remains comparatively stable. Press Ctrl+C to stop.

### Real historical IMS vibration replay

1. Open the IMS dashboard.
2. Select 1st_test for the model-compatible replay.
3. Select 1x, 10x or 100x speed.
4. Start simulation and inspect actual inference results, risk, health and timestamps.
5. Acknowledge generated HIGH/CRITICAL alerts and create maintenance tasks where applicable.
6. Stop the simulator using its dashboard control.

The simulator sends observations through the ingestion pipeline and uses actual ML inference for compatible vibration windows. Live results are marked source=simulator and simulation=true. The four-channel datasets can be stored but cannot be scored by the saved eight-channel IMS model.

## API reference

Express base URL: http://localhost:5000. FastAPI base URL: http://127.0.0.1:8000. Paths below reflect the upgraded implementation; inspect the current route validators and FastAPI Swagger for exact payload contracts.

### Machine and telemetry APIs

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | /api/health | Application/database health |
| GET | /api/overview | Fleet summary |
| GET | /api/machines | Registered machines |
| GET | /api/machines/:deviceUuid/telemetry | Telemetry history |
| GET | /api/machines/:deviceUuid/predictions | Prediction history |
| GET | /api/machines/:machineId/sensor-thresholds | Sensor limits |
| PUT | /api/machines/:machineId/sensor-thresholds | Update configured limits |
| POST | /api/v1/telemetry/ingest | Legacy and normalized telemetry ingestion |
| POST | /api/telemetry | Normalized multi-sensor ingestion |
| GET | /api/telemetry/latest?machineId=CM-03 | Latest reading |

### Simulator APIs

| Method | Endpoint |
| --- | --- |
| GET | /api/simulator/status |
| POST | /api/simulator/start |
| POST | /api/simulator/stop |

### IMS and inference APIs

| Service | Method | Endpoint |
| --- | --- | --- |
| Express | GET | /api/ims/health |
| Express | GET | /api/ims/risk |
| Express | GET | /api/ims/risk/summary |
| Express | GET | /api/ims/risk/trends |
| Express | GET | /api/ims/risk/events |
| Express proxy | POST | /predict/ims |
| FastAPI | GET | /health |
| FastAPI | POST | /predict |
| FastAPI | GET | /predict/ims/health |
| FastAPI | POST | /predict/ims |

### Alert and maintenance APIs

| Method | Endpoint |
| --- | --- |
| GET | /api/alerts |
| GET | /api/alerts/active |
| GET | /api/alerts/:id |
| PATCH | /api/alerts/:id/acknowledge |
| PATCH | /api/alerts/:id/resolve |
| GET | /api/maintenance/tasks |
| POST | /api/maintenance/tasks |
| PATCH | /api/maintenance/tasks/:id |
| GET / POST | /api/maintenance |
| GET / PATCH | /api/maintenance/:id |
| GET | /api/maintenance/history/:deviceUuid |

### Example requests

Illustrative synthetic reading for the legacy ingestion contract:

```powershell
$body = @{
    device_uuid = "CM-03"
    vibration_rms = 2.15
    temp_celsius = 52.3
    current_amps = 15.06
    rpm = 1451
} | ConvertTo-Json

Invoke-RestMethod -Method Post -Uri "http://localhost:5000/api/v1/telemetry/ingest" -ContentType "application/json" -Body $body
```

Use the source-aware normalized contract for explicit simulation or future hardware provenance. Consult docs/ims-hardware-telemetry.md for the implemented schema.

Read-only historical queries:

```powershell
Invoke-RestMethod "http://localhost:5000/api/ims/risk/summary"
Invoke-RestMethod "http://localhost:5000/api/ims/risk/trends?dataset=1st_test&limit=500"
Invoke-RestMethod "http://localhost:5000/api/ims/risk/events?limit=20"
```

## Testing and reported verification

```powershell
npm run test:backend
npm run build
```

| Check | Prior local verification result |
| --- | --- |
| Backend automated tests | 34 passed, 0 failed |
| Frontend production build | Passed, with existing bundle-size advisory |
| Database persistence and restart retention | Passed |
| IMS raw-window inference | Passed for a compatible 20,480-sample, eight-channel recording |
| Simulator start/stop and duplicate-start handling | Passed |
| Alert acknowledgement and maintenance task lifecycle | Passed |
| Historical IMS integrity | Four historical CSV hashes unchanged after simulator integration |
| Browser application API requests | No failures in reported verification |
| Physical hardware testing | Not performed |
| Industrial accuracy / certified RUL | Not established |

These are previous local development reports, not newly executed tests for this README. A reported browser test encountered a blocked external Google Fonts request.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Failed to fetch | Ensure Express is running on port 5000. Inspect API URL, CORS, Network tab and backend logs |
| Port 3000 already in use | Stop the conflicting development process or update frontend URL and CORS consistently |
| DATABASE_URL is required | Verify .env and environment-loading scripts |
| psql works in CMD but not VS Code | Restart VS Code or add the PostgreSQL bin directory to current terminal PATH |
| NumPy not found | Use ml-service/.venv Python, not another system interpreter |
| IMS data unavailable | Verify IMS/ims_risk_analysis.csv and expected backend path |
| Model not loaded | Confirm model/scaler artifacts, metadata and Python dependencies |
| Invalid channel count | Use a compatible eight-channel window; never pad three- or four-channel recordings |
| Sensor status UNCONFIGURED | Set machine-specific limits |
| Git push fails on large files | Exclude raw data, dependencies and generated artifacts; inspect tracked history |

## Repository hygiene

Keep source files, scripts, environment templates and reproduction instructions in Git. Exclude secrets, dependency directories and large generated data. Example additions to .gitignore:

```gitignore
.env
.env.*
!.env.example
node_modules/
dist/
.venv/
venv/
__pycache__/
*.pyc
IMS/IMS/
IMS/extracted/
IMS/__MACOSX/
IMS/models/*.joblib
ml-service/models/*.joblib
IMS/ims_features.csv
IMS/ims_features_sample.csv
IMS/ims_predictions.csv
IMS/ims_degradation_analysis.csv
IMS/ims_risk_analysis.csv
docs/*.mp4
*.rar
*.log
```

Ignored datasets and artifacts must be restored or regenerated locally. Adding a file to .gitignore does not remove it from existing Git commits; inspect history before cleanup and never force-push blindly.

## Roadmap and limitations

### Software prototype implemented (reported)

- [x] PostgreSQL-backed telemetry, prediction and maintenance persistence.
- [x] Synthetic-data ML and statistical fallback.
- [x] IMS real research dataset feature extraction and historical analytics.
- [x] Compatible IMS inference and timestamp-based simulator.
- [x] Multi-sensor risk, historical RUL and maintenance workflow.
- [x] Dashboard simulator and maintenance controls.

### Future improvements

- [ ] Audit model preprocessing consistency and validate by experiment and channel layout.
- [ ] Acquire ESP32 and physical sensors; calibrate them on a low-voltage test rig.
- [ ] Train and validate a vibration model compatible with the actual hardware measurements.
- [ ] Add device identity, authenticated ingestion, secure transport, payload caps and rate limits.
- [ ] Collect representative operating data and assess detection performance against independent labels.
- [ ] Evaluate RUL estimates against held-out run-to-failure histories.
- [ ] Extend regression tests, deployment monitoring and backup/restore procedures.

The prototype does not presently have device authentication. Do not expose unauthenticated ingestion to the public internet. Model outputs cannot substitute for qualified maintenance judgment or machinery safety systems.

## Credits and acknowledgements

- Original project: [Priyanshi0907/NexFactory](https://github.com/Priyanshi0907/NexFactory), developed by Team Gamma for Build With Bharat.
- Upstream contributors: Priyanshi Choudhary, Raina Goel, Kunal Chauhan and Kartik Tyagi.
- Upgraded implementation documented here: PostgreSQL, Python ML service, IMS research-data analytics, simulation, multi-sensor risk and maintenance workflows.
- Dataset acknowledgement: IMS bearing research data distributed through the NASA prognostics data repository.

Preserve upstream copyright and license notices when redistributing source. Refer to the repository's LICENSE file, where present, and applicable dataset terms.

---

<div align="center">

**NexFactory AI — Turning machine observations into maintenance decisions.**

Research and engineering prototype · Software-first · Hardware-ready

</div>

