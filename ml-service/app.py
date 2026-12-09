"""RoNose ML service: trains and predicts from the 6-number features the site sends.

It never reads Firestore. The site sends already-chosen examples, so this file is only validation,
storage, and the maths in ml.py.
"""
from __future__ import annotations

import json
import math
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import AfterValidator, BaseModel, Field

import auth
import ml
import store

SERVICE_VERSION = "1.0.0"
BUNDLED_DAY_ZERO = json.loads((Path(__file__).parent / "bundled_dayzero.json").read_text("utf-8"))

Label = Literal["Segar", "Waspada", "Berjamur"]
Id = Annotated[str, Field(min_length=1, max_length=64)]


def _finite(vector: list[float]) -> list[float]:
    # Differences of two millivolt medians, so anything beyond this is a bad client, not a measurement.
    if not all(math.isfinite(x) and abs(x) <= 20000 for x in vector):
        raise ValueError("fitur harus angka terbatas dalam mV")
    return vector


Vector = Annotated[list[float], Field(min_length=6, max_length=6), AfterValidator(_finite)]


class SupervisedExample(BaseModel):
    runId: Id
    sampleId: Id
    label: Label
    features: Vector
    firmwareStatus: Label | None = None


class DayZeroExample(BaseModel):
    runId: Id
    sampleId: Id
    features: Vector


class TrainRequest(BaseModel):
    supervised: list[SupervisedExample] | None = Field(default=None, max_length=500)
    dayzero: list[DayZeroExample] | None = Field(default=None, max_length=500)


class PredictRequest(BaseModel):
    features: Vector


app = FastAPI(title="RoNose ML", version=SERVICE_VERSION)
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.environ.get(
        "ML_ALLOWED_ORIGINS",
        "https://ronose-iot.web.app,https://ronose-iot.firebaseapp.com,http://localhost:4210,http://127.0.0.1:4210",
    ).split(","),
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _summary(model: dict | None):
    if not model:
        return None
    return {key: model.get(key) for key in ("version", "sampleCount", "runCount", "trainedAt")}


@app.get("/health")
def health():
    return {"service": "ronose-ml", "version": SERVICE_VERSION}


@app.get("/v1/model")
def model_info(uid: str = Depends(auth.account("info", 30))):
    return {"supervised": _summary(store.load(uid, "supervised")), "dayzero": _summary(store.load(uid, "dayzero"))}


def _train(uid: str, kind: str, result: dict) -> dict:
    # A model that no longer has enough data is dropped, so a stale one never keeps predicting.
    if result["outcome"] == "trained":
        result["model"]["trainedAt"] = now()
        store.save(uid, kind, result["model"])
    else:
        store.delete(uid, kind)
    return result


@app.post("/v1/train")
def train(body: TrainRequest, uid: str = Depends(auth.account("train", 10))):
    out = {}
    if body.supervised is not None:
        out["supervised"] = _train(uid, "supervised", ml.train_supervised([e.model_dump() for e in body.supervised]))
    if body.dayzero is not None:
        try:
            out["dayzero"] = _train(uid, "dayzero", ml.train_day_zero([e.model_dump() for e in body.dayzero]))
        except ValueError as error:
            raise HTTPException(422, str(error)) from None
    return out


@app.post("/v1/predict")
def predict(body: PredictRequest, uid: str = Depends(auth.account("predict", 120))):
    supervised = store.load(uid, "supervised")
    day_zero = store.load(uid, "dayzero")
    result = {"supervised": None, "dayzero": None}
    if supervised:
        label, probs = ml.predict_label(body.features, supervised)
        result["supervised"] = {"label": label, "probabilities": dict(zip(supervised["classes"], probs)),
                                "trainedAt": supervised.get("trainedAt")}
    result["dayzero"] = {**ml.compare_day_zero(body.features, day_zero or BUNDLED_DAY_ZERO),
                         "source": "trained" if day_zero else "bundled"}
    return result
