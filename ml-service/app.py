from __future__ import annotations

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from ims_predict import get_ims_model_health, predict_ims
from model import load_artifact, predict


class TelemetryInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    device_uuid: str = Field(min_length=1)
    vibration_rms: float
    temperature_celsius: float
    current_amps: float
    rpm: float


class ImsVibrationInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    vibration: list[list[float]] = Field(min_length=1)


app = FastAPI(title="NexFactory Isolation Forest Service")


@app.get("/health")
def health() -> dict[str, object]:
    model_loaded = load_artifact() is not None
    return {"status": "ok" if model_loaded else "degraded", "model_loaded": model_loaded}


@app.post("/predict")
def predict_endpoint(payload: TelemetryInput) -> dict[str, object]:
    try:
        return predict(payload.model_dump(exclude={"device_uuid"}))
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail={"status": "model_unavailable"}) from error
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


@app.get("/predict/ims/health")
def ims_health() -> dict[str, object]:
    return get_ims_model_health()


@app.post("/predict/ims")
def ims_predict_endpoint(payload: ImsVibrationInput) -> dict[str, object]:
    try:
        return predict_ims(payload.vibration)
    except FileNotFoundError as error:
        raise HTTPException(status_code=503, detail="IMS model artifacts unavailable") from error
    except (ValueError, TypeError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error