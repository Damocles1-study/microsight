import asyncio
from hashlib import sha256
from io import BytesIO
import json

import cv2
import httpx
import numpy as np
from PIL import Image
import pytest

from backend.app import inspect as cli
from backend.app.api import inspections as api
from backend.app.main import app
from backend.app.vision import inspection as service
from backend.app.vision.baseline import Config, AbsDiff
from backend.app.vision.pcb import generate, png, SEED


@pytest.fixture(scope="module")
def pair():
    return generate()


@pytest.fixture(autouse=True)
def storage(tmp_path, monkeypatch):
    monkeypatch.setattr(service, "OUTPUT", tmp_path / "outputs/a1")
    monkeypatch.setattr(cli, "OUTPUT", service.OUTPUT)
    monkeypatch.setattr(cli, "ROOT", tmp_path)


def request(path="", method="GET", **kwargs):
    async def call():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                     base_url="http://127.0.0.1:8131/api/v1/") as client:
            return await client.request(method, path, **kwargs)
    return asyncio.run(call())


def post(ref, sample, params=None, **headers):
    token = request("session").json()["token"]
    return request("inspections", "POST", params=params,
                   headers={"X-MicroSight-Token": token, **headers},
                   files={"reference": ("../../sample.png", ref), "sample": ("sample.png", sample)})


def check_error(response, status, code):
    assert response.status_code == status
    assert response.json()["code"] == code
    assert response.json()["request_id"] == response.headers["x-request-id"]
    assert "OK" not in response.text and "defects" not in response.json()


def test_generator(pair):
    images, truth = pair
    assert generate() == pair and generate(1)[0]["defect"] != images["defect"]
    assert images["clean"] == images["reference"]
    assert all(sha256(data).hexdigest() == truth["sha256"][k] for k, data in images.items())


def test_cli_api_parity_and_pixels(pair, tmp_path, monkeypatch, capsys):
    images, truth = pair
    paths = [tmp_path / f"{k}.png" for k in ("reference", "defect")]
    for p in paths:
        p.write_bytes(images[p.stem])
    monkeypatch.setattr("sys.argv", ["inspect", *map(str, paths), "--synthetic-seed", str(SEED)])
    assert cli.main() == 0
    local = json.loads(capsys.readouterr().out)
    r = post(images["reference"], images["defect"], {"synthetic_seed": SEED})
    assert r.status_code == 201
    result = r.json()
    endpoint = "inspections/" + result["id"]
    assert request(endpoint).json() == result
    for key in result.keys() - {"id", "created_at", "algorithm_ms", "preprocess_ms"}:
        assert local[key] == result[key]
    assert result["id"] != local["id"]
    assert result["verdict"] == "NG" and result["reason"] is None
    assert result["source_type"] == "synthetic" and result["declared_seed"] == SEED
    assert [d["bbox"] for d in result["defects"]] == truth["truth_xyxy_half_open"]["defect"]
    assert [d["area_px"] for d in result["defects"]] == [208, 252]
    assert [d["direction"] for d in result["defects"]] == ["darker", "brighter"]
    layers = {}
    for key, name in result["artifacts"].items():
        image = request(endpoint + "/" + name)
        assert image.headers["content-type"] == "image/png"
        assert image.content == (service.OUTPUT / local["id"] / name).read_bytes()
        if key in ("reference", "sample"):
            assert sha256(image.content).hexdigest() == result["sha256"][key]
            assert image.content == paths[int(key == "sample")].read_bytes()
        layers[key] = np.array(Image.open(BytesIO(image.content)))
    assert set(layers) == set(service.LAYERS)
    assert np.count_nonzero(layers["mask"]) == 460
    assert np.array_equal(layers["mask"] > 0, layers["diff"] > 35)
    assert tuple(layers["overlay"][210, 134]) == (255, 220, 0)
    assert np.ptp(layers["overlay"][211, 134]) == 0
    for name in ("result.json", "truth.json", "%2E%2E%2Fsecret"):
        assert request(endpoint + "/" + name).status_code == 404
    layer = service.OUTPUT / result["id"] / "mask.png"
    layer.unlink()
    layer.symlink_to(paths[0])
    assert request(endpoint + "/mask.png").status_code == 404


@pytest.mark.parametrize("name,params,verdict,n", [
    ("clean", {}, "OK", 0), ("faint", {}, "OK", 0), ("glare", {}, "NG", 1),
    ("faint", {"threshold": 17}, "NG", 1), ("faint", {"threshold": 18}, "OK", 0),
    ("defect", {"min_area": 209}, "NG", 1), ("defect", {"min_area": 253}, "REVIEW", 0),
])
def test_sensitivity(pair, name, params, verdict, n):
    images, _ = pair
    body = post(images["reference"], images[name], params).json()
    assert (body["verdict"], len(body["defects"])) == (verdict, n)
    assert body["source_type"] == "unspecified" and body["declared_seed"] is None
    if verdict == "REVIEW":
        assert body["reason"] == "all_changes_filtered"


def test_gray_edge_and_opening():
    ref = np.tile(np.arange(64, dtype=np.uint8), (64, 1))
    sample = ref.copy()
    sample[:4, :4] += 60
    sample[36, 32] += 100
    result = AbsDiff().inspect(ref, sample, Config(min_area=1))
    assert [d.bbox for d in result.defects] == [(0, 0, 4, 4)]
    assert result.defects[0].score == 60 and result.mask[36, 32] == 0
    assert len(AbsDiff().inspect(ref, sample, Config(kernel=1, min_area=1)).defects) == 2
    assert cv2.getNumThreads() == 1


def test_quality(pair):
    images, _ = pair
    ref = images["reference"]
    for sample, reason in [(Image.new("L", (640, 640)), "low_texture"),
                           (Image.open(BytesIO(ref)).convert("L").point(lambda x: 255-x), "excessive_change")]:
        body = post(ref, png(sample)).json()
        assert body["verdict"] == "REVIEW" and body["reason"] == reason and not body["defects"]


def test_bad_input(pair, monkeypatch):
    ref = pair[0]["reference"]
    for bad, code in [(b"bad", "invalid_png"), (b"", "invalid_png"), (ref[:-1], "invalid_png"),
                      (ref[:123] + bytes([ref[123] ^ 1]) + ref[124:], "invalid_png"),
                      (png(Image.new("RGB", (320, 640))), "size_mismatch"),
                      (png(Image.new("RGBA", (4, 4))), "unsupported_image"),
                      (png(Image.new("I;16", (4, 4))), "unsupported_image")]:
        check_error(post(ref, bad), 422, code)
    monkeypatch.setattr(service, "MAX_PIXELS", 400000)
    check_error(post(ref, ref), 413, "pixel_limit")
    monkeypatch.setattr(service, "MAX_BYTES", len(ref)-1)
    check_error(post(ref, ref), 413, "file_too_large")
    monkeypatch.setattr(service, "MAX_BYTES", 32)
    check_error(post(ref, ref), 413, "body_too_large")
    assert not list(service.OUTPUT.iterdir())


def test_access_and_config(pair):
    ref = pair[0]["reference"]
    check_error(request("inspections", "POST"), 403, "forbidden")
    check_error(post(ref, ref, Origin="https://untrusted.invalid"), 403, "forbidden")
    check_error(post(ref, ref, {"kernel": 2}), 422, "invalid_config")
    check_error(post(ref, ref, {"threshold": 255}), 422, "invalid_request")
    check_error(post(ref, ref, {"min_area": 0}), 422, "invalid_request")
    assert request("inspections/not-an-id").status_code == 422
    with api.BUSY:
        check_error(post(ref, ref), 429, "busy")
    assert not service.OUTPUT.exists()


def test_write_failure_no_partial_result(pair, monkeypatch):
    ref = pair[0]["reference"]
    monkeypatch.setattr(cv2, "imwrite", lambda *args: False)
    check_error(post(ref, ref), 500, "processing_failed")
    assert not list(service.OUTPUT.iterdir())


def test_form_and_contract(pair):
    schema = request("openapi.json").json()["paths"]["/api/v1/inspections"]["post"]
    fields = schema["requestBody"]["content"]["multipart/form-data"]["schema"]
    assert fields["required"] == ["reference", "sample"]
    headers = {"X-MicroSight-Token": request("session").json()["token"]}
    ref = pair[0]["reference"]
    check_error(request("inspections", "POST", headers=headers, files={"sample": ref}),
                422, "missing_pair")
    check_error(request("inspections", "POST", headers=headers, content=b"not a pair"),
                415, "invalid_form")
    check_error(request("inspections", "POST", headers=headers, files={
        "sample": ref, "reference": ref, "extra": ref}), 400, "http_400")


def test_bad_record_and_disk_limit(pair, monkeypatch):
    ref = pair[0]["reference"]
    uid = post(ref, ref).json()["id"]
    (service.OUTPUT / uid / "result.json").write_text("{")
    check_error(request("inspections/" + uid), 500, "invalid_result")
    usage = service.shutil.disk_usage(service.OUTPUT)
    monkeypatch.setattr(service.shutil, "disk_usage", lambda path: usage._replace(free=24000000000))
    check_error(post(ref, ref), 507, "storage_limit")


def test_invalid_cli(tmp_path, monkeypatch, capsys):
    broken = tmp_path / "private.png"
    broken.write_bytes(b"bad")
    monkeypatch.setattr("sys.argv", ["inspect", str(broken), str(broken)])
    assert cli.main() == 1
    output = capsys.readouterr()
    assert not output.out and "private" not in output.err
    assert json.loads(output.err)["verdict"] == "ERROR"
