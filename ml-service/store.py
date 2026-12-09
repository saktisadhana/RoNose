"""One JSON file per account and model kind. Space disks are not persistent: after a restart the
site notices `null` from /v1/predict and retrains from its stored features, so nothing here is precious."""
from __future__ import annotations

import hashlib
import json
import os
import tempfile
import threading
from pathlib import Path

_lock = threading.Lock()


def _path(uid: str, kind: str) -> Path:
    root = Path(os.environ.get("ML_MODEL_DIR", "models"))
    root.mkdir(parents=True, exist_ok=True)
    return root / f"{hashlib.sha256(uid.encode()).hexdigest()[:32]}-{kind}.json"


def load(uid: str, kind: str) -> dict | None:
    with _lock:
        try:
            return json.loads(_path(uid, kind).read_text("utf-8"))
        except FileNotFoundError:
            return None


def save(uid: str, kind: str, model: dict) -> None:
    path = _path(uid, kind)
    with _lock:
        fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(model, handle)
        os.replace(tmp, path)


def delete(uid: str, kind: str) -> None:
    with _lock:
        _path(uid, kind).unlink(missing_ok=True)
