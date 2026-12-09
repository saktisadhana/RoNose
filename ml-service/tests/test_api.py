import base64
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import auth
from app import app

FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "parity.json").read_text("utf-8"))


def token(uid="u1"):
    def part(obj):
        return base64.urlsafe_b64encode(json.dumps(obj).encode()).rstrip(b"=").decode()
    return f"{part({'alg': 'none'})}.{part({'iss': 'https://securetoken.google.com/demo-ronose', 'user_id': uid})}."


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("ML_ALLOW_EMULATOR", "1")
    monkeypatch.setenv("ML_MODEL_DIR", str(tmp_path))
    monkeypatch.delenv("ML_ALLOWED_UIDS", raising=False)
    auth._hits.clear()
    return TestClient(app)


def headers(uid="u1"):
    return {"Authorization": f"Bearer {token(uid)}"}


def test_health_needs_no_login(client):
    assert client.get("/health").json()["service"] == "ronose-ml"


def test_login_is_required_and_checked(client, monkeypatch):
    assert client.post("/v1/predict", json={"features": [0] * 6}).status_code == 401
    monkeypatch.setenv("ML_ALLOW_EMULATOR", "0")
    monkeypatch.setattr(auth, "_claims", lambda _: (_ for _ in ()).throw(ValueError("bad")))
    assert client.post("/v1/predict", json={"features": [0] * 6}, headers=headers()).status_code == 401


def test_allow_list(client, monkeypatch):
    monkeypatch.setenv("ML_ALLOWED_UIDS", "someone-else")
    assert client.post("/v1/predict", json={"features": [0] * 6}, headers=headers()).status_code == 403
    monkeypatch.setenv("ML_ALLOWED_UIDS", "someone-else, u1")
    assert client.post("/v1/predict", json={"features": [0] * 6}, headers=headers()).status_code == 200


def test_untrained_account_gets_bundled_day_zero_only(client):
    body = client.post("/v1/predict", json={"features": [0, 0, 0, 0, 0, 0]}, headers=headers()).json()
    assert body["supervised"] is None
    assert body["dayzero"]["source"] == "bundled" and body["dayzero"]["kind"] in ("similar", "different")


def test_train_then_predict_per_account(client):
    sup, day = FIXTURE["supervised"], FIXTURE["dayZero"]
    trained = client.post("/v1/train", json={"supervised": sup["examples"], "dayzero": day["examples"]}, headers=headers()).json()
    assert trained["supervised"]["outcome"] == trained["dayzero"]["outcome"] == "trained"
    assert trained["supervised"]["model"]["trainedAt"]

    probe = sup["probes"][2]
    body = client.post("/v1/predict", json={"features": probe["features"]}, headers=headers()).json()
    assert body["supervised"]["label"] == probe["label"]
    assert body["dayzero"]["source"] == "trained"
    info = client.get("/v1/model", headers=headers()).json()
    assert info["supervised"]["sampleCount"] == 11 and info["dayzero"]["sampleCount"] == 6

    other = client.post("/v1/predict", json={"features": probe["features"]}, headers=headers("u2")).json()
    assert other["supervised"] is None  # models belong to one account


def test_a_model_without_enough_data_is_dropped(client):
    sup = FIXTURE["supervised"]["examples"]
    client.post("/v1/train", json={"supervised": sup}, headers=headers())
    short = client.post("/v1/train", json={"supervised": sup[:2]}, headers=headers()).json()
    assert short["supervised"]["outcome"] == "short"
    assert client.post("/v1/predict", json={"features": [0] * 6}, headers=headers()).json()["supervised"] is None


def test_bad_input_is_rejected(client):
    for features in ([1, 2, 3], [0] * 7, [0, 0, 0, 0, 0, 1e9], [0, 0, 0, 0, 0, "x"]):
        assert client.post("/v1/predict", json={"features": features}, headers=headers()).status_code == 422
    dup = [FIXTURE["dayZero"]["examples"][0]] * 5
    assert client.post("/v1/train", json={"dayzero": dup}, headers=headers()).status_code == 422
    assert client.post("/v1/train", json={"supervised": [{"runId": "r", "sampleId": "s", "label": "Basi", "features": [0] * 6}]},
                       headers=headers()).status_code == 422


def test_rate_limit(client):
    codes = [client.get("/v1/model", headers=headers()).status_code for _ in range(31)]
    assert codes[:30] == [200] * 30 and codes[30] == 429
