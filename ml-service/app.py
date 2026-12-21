from __future__ import annotations

import os
import re
import secrets
import threading

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

import cloud_demo


class TelemetryInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    device_uuid: str = Field(min_length=1)
    vibration_rms: float
    temperature_celsius: float
    current_amps: float
    rpm: float


class ImsVibrationInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    vibration: list[tuple[float, float, float, float, float, float, float, float]] = Field(min_length=32, max_length=50000)


app = FastAPI(title="NexFactory Isolation Forest Service")


token = os.getenv("ML_API_TOKEN", "")
production = os.getenv("NODE_ENV") == "production"
mode = os.getenv("ARTIFACT_MODE", "reduced" if production else "local_research")
if mode not in ("reduced", "local_research", "cloud_demo"):
    raise RuntimeError("Invalid ARTIFACT_MODE")
reduced = mode == "reduced"
demo = mode == "cloud_demo"
if mode == "local_research":
    from ims_predict import get_ims_model_health, predict_ims
    from model import load_artifact, predict
if production and not re.fullmatch("[0-9a-f]{64}", token):
    raise RuntimeError("Set ML_API_TOKEN")
slot = threading.Lock()


@app.middleware("http")
async def protect(request: Request, call_next):
    if request.method != "POST":
        return await call_next(request)
    if token and not secrets.compare_digest(request.headers.get("authorization", "").encode(), ("Bearer " + token).encode()):
        return JSONResponse({"detail": "Unauthorized"}, 401)
    if reduced:
        return JSONResponse({"detail": "Reduced mode: inference disabled"}, 503)
    if production:
        size = request.headers.get("content-length", "")
        if not size.isdecimal() or len(size) > 8 or int(size) > 10485760:
            return JSONResponse({"detail": "Bounded Content-Length required"}, 413)
    if not slot.acquire(blocking=False):
        return JSONResponse({"detail": "Inference busy"}, 429)
    try:
        return await call_next(request)
    finally:
        slot.release()


@app.get("/live")
def live():
    return {"alive": True}


@app.get("/ready")
def ready():
    if reduced:
        return JSONResponse({"mode": mode, "ready": False, "telemetry": False, "ims": False,
                             "error": "Model artifacts excluded"}, 503)
    telemetry = health()["model_loaded"]
    ims = False if demo else get_ims_model_health()["model_loaded"]
    ok = telemetry and (demo or ims)
    return JSONResponse({"mode": mode, "ready": ok, "telemetry": telemetry, "ims": ims}, 200 if ok else 503)


@app.get("/health")
def health() -> dict[str, object]:
    try:
        model_loaded = cloud_demo.validate() if demo else not reduced and load_artifact() is not None
    except Exception:
        model_loaded = False
    return {"status": "ok" if model_loaded else "degraded", "model_loaded": model_loaded}


@app.post("/predict")
def predict_endpoint(payload: TelemetryInput) -> dict[str, object]:
    try:
        if demo:
            require_demo()
            return cloud_demo.predict(payload.model_dump(exclude={"device_uuid"}))
        return predict(payload.model_dump(exclude={"device_uuid"}))
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail={"status": "model_unavailable"}) from error
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


@app.get("/predict/ims/health")
def ims_health() -> dict[str, object]:
    if demo or reduced:
        return {"status": mode, "model_loaded": False}
    return get_ims_model_health()


@app.post("/predict/ims")
def ims_predict_endpoint(payload: ImsVibrationInput) -> dict[str, object]:
    if demo:
        raise HTTPException(503, "IMS recordings require local research mode")
    try:
        return predict_ims(payload.vibration)
    except FileNotFoundError as error:
        raise HTTPException(status_code=503, detail="IMS model artifacts unavailable") from error
    except (ValueError, TypeError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

def require_demo():
    if not demo or not health()["model_loaded"]:
        raise HTTPException(503, "Cloud demonstration model unavailable")


class Scenario(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scenario: str
    step: int = Field(ge=0, le=1000000)


@app.post("/demo/simulate")
def simulate(payload: Scenario):
    require_demo()
    if payload.scenario not in cloud_demo.SCENARIOS:
        raise HTTPException(422, "Invalid scenario")
    reading = cloud_demo.generate(payload.scenario, 1, 750000 + payload.step, payload.step)[0]
    return {"reading": reading, **cloud_demo.predict(reading)}
