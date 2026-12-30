from io import BytesIO
import json
from types import SimpleNamespace

import cv2
import numpy as np
import pytest

from backend.app.vision.baseline import Config
from backend.app.vision.inspection import decode
from backend.app.vision.registration import Limits, register
from scripts.a2_data import fixture, groups
from scripts.a2_metrics import iou, match, summarize, timings
from scripts import benchmark_a2 as bench

PLAN = json.loads(bench.PLAN.read_text())
LIMITS = Limits(**PLAN["registration"])


def pixels(case, **condition):
    images, item = fixture(3101, case, condition)
    return [decode(BytesIO(im))[1] for im in images], item


def test_synthetic_pixels_and_groups():
    assert fixture(3101, "pair", {}) == fixture(3101, "pair", {})
    seeds = PLAN["groups"]["dev"] + PLAN["groups"]["test"]
    assert len(seeds) == len(set(seeds)) == 6
    assert len(set(PLAN["cases"])) * len(seeds) == 24
    plan = json.loads(bench.PLAN.read_text())
    plan["groups"]["test"].append(seeds[0])
    with pytest.raises(ValueError):
        next(groups(plan, "dev"))
    (ref, sample), item = pixels("pair")
    truth = np.zeros_like(ref)
    for x, y, r, b in item["truth"]:
        truth[y:b, x:r] = 1
    assert np.array_equal(ref != sample, truth)
    assert fixture(3102, "pair", {})[1]["sha256"][0] != item["sha256"][0]


@pytest.mark.parametrize("dx,dy", [(0, 0), (7, -5), (-8, 4), (-4, -3), (6, 9)])
def test_alignment(dx, dy):
    (ref, sample), item = pixels("pair", dx=dx, dy=dy)
    before = ref.copy(), sample.copy()
    a = register(ref, sample, Config(), LIMITS)
    assert a.quality["status"] == "registered"
    forward = np.array(a.quality["reference_to_sample"])
    assert np.array_equal(forward[:2], item["true_reference_to_sample"])
    assert np.array_equal(forward @ a.quality["sample_to_reference"], np.eye(3))
    assert [list(d.bbox) for d in a.detection.defects] == item["truth"]
    assert cv2.countNonZero(a.valid) == (640-abs(dx))*(640-abs(dy))
    assert not a.detection.mask[a.valid == 0].any()
    assert not a.detection.diff[a.valid == 0].any()
    assert np.array_equal(ref, before[0]) and np.array_equal(sample, before[1])


def test_invalid_strip():
    (ref, sample), _ = pixels("clean", dx=7, dy=-5)
    sample[:, :7] = sample[-5:, :] = 255
    a = register(ref, sample, Config(), LIMITS)
    assert a.detection.verdict == "OK" and not a.detection.diff.any()


@pytest.mark.parametrize("condition,reason", [
    ({"dx": 38}, "large_shift"), ({"degrees": 2}, "weak_peak"), ({"offset": 70}, "high_residual")
])
def test_review(condition, reason):
    arrays, _ = pixels("clean", **condition)
    row, result, a = bench.predict(*arrays, Config(), LIMITS)
    assert row["verdict"] == "REVIEW" and row["reason"] == reason
    assert a.quality["status"] == "needs_review" and result is None and not row["predictions"]


def test_blank_mismatch():
    image = np.zeros((100, 100), np.uint8)
    assert register(image, image, Config(), LIMITS).quality["reason"] == "low_texture"
    assert register(image, image[1:], Config(), LIMITS).quality["reason"] == "size_mismatch"


def test_assignment_and_na():
    a, b = [1, 1, 5, 5], [1, 1, 3, 5]
    assert iou(a, b) == .5 and iou(a, [5, 5, 6, 6]) == 0
    assert match([b, a, a], [a], .5) == dict(matches=[[1, 0, 1]], fp_indices=[0, 2], fn_indices=[])
    assert match([b], [a], .5)["matches"] == [[0, 0, .5]]
    assert match([b], [a], .51)["fn_indices"] == [0]
    with pytest.raises(ValueError):
        match([], [], 0)
    empty = dict(verdict="OK", **match([], [], .5))
    assert all(summarize([empty])[k] is None for k in ("precision", "recall", "f1", "matched_iou"))
    review = dict(verdict="REVIEW", **match([], [b], .5))
    fp = dict(verdict="NG", **match([b], [], .5))
    stats = summarize([empty, review, fp])
    assert stats["n"] == 3 and stats["fp"] == stats["fn"] == 1 and stats["f1"] == 0
    assert timings([99, 1, 4, 2, 3]) == dict(first=99, warm_n=4, p50=2, p95=4)


def test_replay_dev(tmp_path):
    plan = json.loads(bench.PLAN.read_text())
    plan["conditions"] = {"shift": plan["conditions"]["shift"]}
    plan["groups"]["dev"] = [3101]
    results = []
    for k in ("first", "second"):
        folder = tmp_path / k
        folder.mkdir()
        report = bench.run(plan, "dev", folder)
        results.append((report["manifest_hash"], report["predictions_hash"]))
        assert report["methods"]["B-default"]["total"]["tp"] == 2
        assert (folder/"B-default/registered_reference.png").is_file()
    assert results[0] == results[1]


def test_disk_guard(monkeypatch):
    monkeypatch.setattr(bench.shutil, "disk_usage", lambda _: SimpleNamespace(free=25_000_000_000))
    with pytest.raises(OSError):
        bench.reserve("dev")
