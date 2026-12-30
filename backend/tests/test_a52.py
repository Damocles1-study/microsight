from base64 import b64decode
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path

import numpy as np
from PIL import Image

from backend.app.api import gallery
from backend.app.vision import inspection
from backend.tests.test_a32 import call

PATH = "gallery/difference"


def test_gallery_reproduces_a1_without_storage(tmp_path, monkeypatch):
    monkeypatch.setattr(inspection, "OUTPUT", tmp_path / "outputs/a1")
    recorded = json.loads(Path("experiments/results/A1-defect.json").read_text())
    response = call("GET", PATH)
    assert response.status_code == 200
    data = response.json()
    assert "id" not in data and "truth" not in data
    for key in ("engine_version", "config", "verdict", "reason", "defects", "source_type"):
        assert data[key] == recorded[key]
    assert data["seed"] == recorded["declared_seed"] and data["generator"] == "pcb-pair-2"
    ref, sample = gallery.demo_pair()
    diff = b64decode(data["diff_png"], validate=True)
    for key, raw in [("reference", ref), ("sample", sample), ("diff", diff)]:
        assert sha256(raw).hexdigest() == data["sha256"][key]
        if key != "diff":
            assert data["sha256"][key] == recorded["sha256"][key]
    def gray(raw):
        return np.asarray(Image.open(BytesIO(raw)).convert("L"), dtype=np.int16)
    np.testing.assert_array_equal(gray(diff), abs(gray(ref) - gray(sample)))
    assert not list(tmp_path.iterdir())


def test_gallery_follows_pixels_and_respects_cpu_lock(monkeypatch):
    ref, _ = gallery.demo_pair()
    monkeypatch.setattr(gallery, "demo_pair", lambda: (ref, ref))
    with gallery.BUSY:
        assert call("GET", PATH).status_code == 429
    data = call("GET", PATH).json()
    assert data["verdict"] == "OK" and data["defects"] == []
    assert not Image.open(BytesIO(b64decode(data["diff_png"]))).getbbox()
    assert call("POST", PATH).status_code == 405
