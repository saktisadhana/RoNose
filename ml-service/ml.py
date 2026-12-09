"""Training and prediction maths for the RoNose ML service.

Mirrors src/supervisedModel.mjs (3-class logistic, leave-one-sample-out) and
src/dayZeroReference.mjs (day-0 similarity). tests/test_parity.py replays a fixture generated
from the JS code, so the two cannot drift apart unnoticed.

A feature vector is 6 numbers in the site's sensor order (mq3, mq2, mq4, mq5, mq8, mq9): the median
of seconds 50-59 minus the median of seconds 0-9 of a 60 s sampling run, in millivolts.
"""
from __future__ import annotations

import math

import numpy as np

CLASS_ORDER = ["Segar", "Waspada", "Berjamur"]
MIN_PER_CLASS = 3
MIN_DAY_ZERO = 5
FEATURES = 6
STD_FLOOR = 50.0    # keeps near-constant channels from dominating the logistic scaling
SCALE_FLOOR = 50.0  # same, for the day-0 distance
LAMBDA = 0.5
RATE = 0.25
STEPS = 300


def _softmax(logits: np.ndarray) -> np.ndarray:
    exps = np.exp(logits - logits.max(axis=-1, keepdims=True))
    return exps / exps.sum(axis=-1, keepdims=True)


def fit_logistic(vectors, labels, classes):
    x = np.asarray(vectors, dtype=float)
    count = len(x)
    mean = x.mean(axis=0)
    std = np.maximum(STD_FLOOR, np.sqrt(((x - mean) ** 2).sum(axis=0)) / math.sqrt(count))
    z = (x - mean) / std
    onehot = np.eye(len(classes))[[classes.index(label) for label in labels]]
    weights = np.zeros((len(classes), FEATURES))
    bias = np.zeros(len(classes))
    for _ in range(STEPS):
        diff = (_softmax(z @ weights.T + bias) - onehot) / count
        bias = bias - RATE * diff.sum(axis=0)
        weights = weights - RATE * (diff.T @ z + LAMBDA / count * weights)
    return {"classes": list(classes), "mean": mean, "std": std, "weights": weights, "bias": bias}


def probabilities(vector, model) -> list[float]:
    z = (np.asarray(vector, dtype=float) - np.asarray(model["mean"])) / np.asarray(model["std"])
    weights = np.asarray(model["weights"]).reshape(len(model["classes"]), FEATURES)
    return _softmax(weights @ z + np.asarray(model["bias"])).tolist()


def predict_label(vector, model) -> tuple[str, list[float]]:
    probs = probabilities(vector, model)
    return model["classes"][int(np.argmax(probs))], probs


def train_supervised(examples: list[dict]) -> dict:
    """examples: one per loaf, {runId, sampleId, label, features, firmwareStatus}."""
    coverage = {}
    for name in CLASS_ORDER:
        items = [e for e in examples if e["label"] == name]
        coverage[name] = {"samples": len({e["sampleId"] for e in items}), "runs": len(items)}
    classes = [name for name in CLASS_ORDER if coverage[name]["samples"] >= MIN_PER_CLASS]
    usable = [e for e in examples if e["label"] in classes]
    if len(classes) < 2 or len(usable) < 6:
        return {"outcome": "short", "classes": classes, "usable": len(usable), "coverage": coverage}

    fitted = fit_logistic([e["features"] for e in usable], [e["label"] for e in usable], classes)
    sample_ids = list(dict.fromkeys(e["sampleId"] for e in usable))
    stats = dict(modelCorrect=0, firmwareCorrect=0, freshTotal=0, modelFreshFalseAlarm=0, firmwareFreshFalseAlarm=0,
                 moldTotal=0, modelMoldMissed=0, firmwareMoldMissed=0)
    for held_out in sample_ids:
        fold = fit_logistic([e["features"] for e in usable if e["sampleId"] != held_out],
                            [e["label"] for e in usable if e["sampleId"] != held_out], classes)
        for item in (e for e in usable if e["sampleId"] == held_out):
            predicted, _ = predict_label(item["features"], fold)
            firmware = item.get("firmwareStatus")
            stats["modelCorrect"] += predicted == item["label"]
            stats["firmwareCorrect"] += firmware == item["label"]
            if item["label"] == "Segar":
                stats["freshTotal"] += 1
                stats["modelFreshFalseAlarm"] += predicted != "Segar"
                stats["firmwareFreshFalseAlarm"] += bool(firmware) and firmware != "Segar"
            if item["label"] == "Berjamur":
                stats["moldTotal"] += 1
                stats["modelMoldMissed"] += predicted != "Berjamur"
                stats["firmwareMoldMissed"] += bool(firmware) and firmware != "Berjamur"
    return {
        "outcome": "trained",
        "model": {
            "version": "supervised-v1",
            "classes": fitted["classes"],
            "mean": fitted["mean"].tolist(), "std": fitted["std"].tolist(),
            "weights": fitted["weights"].flatten().tolist(), "bias": fitted["bias"].tolist(),
            "sampleCount": len(sample_ids), "runCount": len(usable),
            "eval": {"total": len(usable), **{k: int(v) for k, v in stats.items()}, "coverage": coverage},
            "runs": [{"runId": e["runId"], "sampleId": e["sampleId"], "label": e["label"]} for e in usable],
        },
    }


def _profile(vectors):
    v = np.asarray(vectors, dtype=float)
    center = np.median(v, axis=0)
    scale = np.maximum(SCALE_FLOOR, 1.4826 * np.median(np.abs(v - center), axis=0))
    return center, scale


def distance(vector, center, scale) -> float:
    z = (np.asarray(vector, dtype=float) - center) / scale
    return float(np.sqrt((z ** 2).sum()) / math.sqrt(FEATURES))


def train_day_zero(examples: list[dict]) -> dict:
    """examples: earliest complete run of each day-0 loaf, {runId, sampleId, features}."""
    if len(examples) < MIN_DAY_ZERO:
        return {"outcome": "short", "samples": len(examples), "labelled": len(examples)}
    if len({e["sampleId"] for e in examples}) != len(examples) or len({e["runId"] for e in examples}) != len(examples):
        raise ValueError("Day-0 examples must come from distinct samples and runs.")
    vectors = [e["features"] for e in examples]
    held_out = [distance(v, *_profile(vectors[:i] + vectors[i + 1:])) for i, v in enumerate(vectors)]
    center, scale = _profile(vectors)
    return {
        "outcome": "trained",
        "model": {
            "version": "day-zero-v1", "sampleCount": len(vectors),
            "center": center.tolist(), "scale": scale.tolist(), "cutoff": max([1.0, *held_out]),
            "runs": [{"runId": e["runId"], "sampleId": e["sampleId"], "score": s} for e, s in zip(examples, held_out)],
        },
    }


def compare_day_zero(vector, model) -> dict:
    score = distance(vector, np.asarray(model["center"]), np.asarray(model["scale"]))
    return {"kind": "similar" if score <= model["cutoff"] else "different", "score": score, "cutoff": model["cutoff"]}
