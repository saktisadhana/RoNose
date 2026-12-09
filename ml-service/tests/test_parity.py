"""The Python port must give the same models and predictions as the JS reference (parity.json)."""
import json
from pathlib import Path

import numpy as np
import pytest

import ml

FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "parity.json").read_text("utf-8"))


def close(actual, expected):
    np.testing.assert_allclose(actual, expected, rtol=1e-9, atol=1e-9)


def test_supervised_training_matches_js():
    expected = FIXTURE["supervised"]["expected"]
    result = ml.train_supervised(FIXTURE["supervised"]["examples"])
    assert result["outcome"] == "trained"
    model = result["model"]
    assert model["classes"] == expected["classes"]
    for key in ("mean", "std", "weights", "bias"):
        close(model[key], expected[key])
    assert model["eval"] == expected["eval"]
    assert model["runs"] == expected["runs"]
    assert (model["sampleCount"], model["runCount"]) == (expected["sampleCount"], expected["runCount"])


def test_supervised_predictions_match_js():
    model = ml.train_supervised(FIXTURE["supervised"]["examples"])["model"]
    for probe in FIXTURE["supervised"]["probes"]:
        label, probs = ml.predict_label(probe["features"], model)
        assert label == probe["label"]
        assert sum(probs) == pytest.approx(1)


def test_day_zero_training_matches_js():
    expected = FIXTURE["dayZero"]["expected"]
    model = ml.train_day_zero(FIXTURE["dayZero"]["examples"])["model"]
    close(model["center"], expected["center"])
    close(model["scale"], expected["scale"])
    close(model["cutoff"], expected["cutoff"])
    close([run["score"] for run in model["runs"]], expected["heldOutScores"])


def test_day_zero_comparison_matches_js():
    model = ml.train_day_zero(FIXTURE["dayZero"]["examples"])["model"]
    for probe in FIXTURE["dayZero"]["probes"]:
        result = ml.compare_day_zero(probe["features"], model)
        assert result["kind"] == probe["kind"]
        close(result["score"], probe["score"])


def test_too_little_data_is_short():
    examples = FIXTURE["supervised"]["examples"]
    assert ml.train_supervised([e for e in examples if e["label"] != "Berjamur"][:5])["outcome"] == "short"
    assert ml.train_day_zero(FIXTURE["dayZero"]["examples"][:4])["outcome"] == "short"
    with pytest.raises(ValueError):
        ml.train_day_zero([FIXTURE["dayZero"]["examples"][0]] * 5)
