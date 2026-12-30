from hashlib import sha256
from math import pi, sqrt

import cv2
import numpy as np
import pytest

from backend.app.api.inspections import BUSY
from backend.app.measurement.engine import GridEngine, fit_contour
from backend.app.measurement.experiment import generate, run
from backend.tests.test_a32 import call


def test_known_geometry():
    result = run("clean")
    frame = result.frames[0]
    assert frame.threshold == 113 and result.stats.count == 6
    for hole, truth, error in zip(frame.holes, result.truth, frame.errors, strict=True):
        fit = hole.fit
        assert not hole.reason and fit.centroid == pytest.approx(truth.center)
        assert fit.diameter == pytest.approx(2*sqrt(fit.area/pi))
        assert fit.circularity == pytest.approx(4*pi*fit.area/fit.perimeter**2)
        assert -1.2 < error < -0.8
        if truth.shape == "circle":
            assert fit.circle_rms < .5 and abs(fit.circle[2]-truth.radii[0]) < 1
    assert truth.diameter == pytest.approx(2*sqrt(50*31))
    assert fit.ellipse[2:4] == pytest.approx((62, 100), abs=1.3)
    assert fit.circle_rms > 6 and fit.ellipse_rms < .5
    assert result.stats.pooled_sd is None


def test_pixel_only_engine_follows_changed_geometry():
    image = np.full((320,480), 190, np.uint8)
    cv2.circle(image, (209, 72), 20, 10, -1)
    _, holes = GridEngine().measure(image)
    assert holes[1].fit.centroid == (209,72)
    assert holes[1].fit.diameter == pytest.approx(40, abs=1.2)
    assert sum(h.reason == "empty" for h in holes) == 5
    cv2.circle(image, (270, 82), 20, 10, -1)
    assert GridEngine().measure(image)[1][1].reason == "ambiguous"
    with pytest.raises(ValueError):
        GridEngine().measure(image.T)


def test_stress_reasons_and_extreme_thresholds():
    result = run("stress")
    assert [h.reason for h in result.frames[0].holes] == [
        "poor_fit", "poor_fit", "poor_fit", "boundary", "too_small", "empty"]
    assert result.stats.count == 0 and result.stats.mae is None and result.stats.rmse is None
    assert fit_contour(np.array([[[8,8]]], np.int32), (0,0)).reason == "too_small"
    image, _ = generate("stress", 4100)
    for threshold in range(1,255):
        assert all(h.reason for h in GridEngine().measure(image, threshold)[1])


def test_simulated_repeats_and_metrics():
    result = run("noise")
    assert result == run("noise")
    assert len(set(f.sha256 for f in result.frames)) == 5
    errors = np.array([f.errors for f in result.frames])
    stats = result.stats
    assert stats.count == stats.total == 30 and stats.repeat_df == 24
    assert stats.mae == pytest.approx(np.mean(abs(errors)))
    assert stats.rmse == pytest.approx(np.sqrt(np.mean(errors**2)))
    assert stats.bias == pytest.approx(np.mean(errors))
    assert stats.pooled_sd == pytest.approx(np.sqrt(np.mean(errors.var(axis=0, ddof=1))))
    assert 0 < stats.pooled_sd < .2
    partial = run("noise", 48)
    assert 0 < partial.stats.count < 30
    for frame in partial.frames:
        for h, error in zip(frame.holes, frame.errors, strict=True):
            assert bool(h.reason) == (error is None)


def test_api_roundtrip_and_threshold():
    path = "measurements/noise"
    result = call("GET", path).raise_for_status().json()
    assert result == run("noise").model_dump(mode="json")
    for f in result["frames"]:
        raw = call("GET", path+"/image.png", params={"seed": f["seed"]}).raise_for_status()
        assert sha256(raw.content).hexdigest() == f["sha256"]
        pixels = cv2.imdecode(np.frombuffer(raw.content, np.uint8), cv2.IMREAD_GRAYSCALE)
        used, holes = GridEngine().measure(pixels)
        assert used == f["threshold"] and [h.model_dump(mode="json") for h in holes] == f["holes"]
    assert result["unit"] == "px" and result["source"] == "synthetic"
    assert run("clean",96).stats.bias < run("clean",150).stats.bias
    assert call("GET", "measurements/clean?threshold=1").json()["stats"]["bias"] is None


def test_bounds_origin_busy():
    for path in ["other", "clean?threshold=0", "noise?threshold=255", "clean/image.png?seed=4101",
                 "noise/image.png?seed=4105"]:
        res = call("GET", "measurements/"+path)
        assert res.status_code == 422 and res.json()["request_id"]
    assert call("GET", "measurements/noise", headers={"Origin":"null"}).status_code == 403
    with BUSY:
        assert call("GET", "measurements/noise").status_code == 429
