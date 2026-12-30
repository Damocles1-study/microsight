"""Local smoke. Stop only a child created here. No scans or remote requests."""
import csv
from base64 import b64decode
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import sqlite3
import subprocess
import time
from urllib.request import urlopen

import httpx
from PIL import Image

root = Path.cwd()
if (os.environ.get("MICROSIGHT_SMOKE_ROOT") != str(root)
        or not root.match("data/cache/smoke-*") or Path(__file__).resolve().parents[1] != root):
    raise SystemExit("请运行 scripts/smoke.sh，禁止直接写入工作台")

port = int(os.environ["PORT"])
base = f"http://127.0.0.1:{port}"
state = Path(f"data/logs/{port}.pid")


def get_health():
    with urlopen(base + "/api/v1/health", timeout=1) as r:
        health = json.load(r)
        assert health["service"] == "MicroSight" and health["status"] == "ok"


def check_inspection():
    folder = Path("data/samples/a1/pcb-pair-2/2401")
    truth = json.loads((folder / "truth.json").read_text())
    with httpx.Client(base_url=base + "/api/v1/", trust_env=False, timeout=10) as client:
        gallery = client.get("gallery/difference").raise_for_status().json()
        diff = b64decode(gallery.pop("diff_png"), validate=True)
        assert gallery == json.loads(Path("experiments/results/A5.2-difference.json").read_text())
        assert sha256(diff).hexdigest() == gallery["sha256"]["diff"]
        assert not list(Path("data/db").iterdir()) and not list(Path("data/outputs").iterdir())
        print("PASS A5.2 HTTP + diff digest, empty smoke DB and outputs", flush=True)
        token = client.get("session").raise_for_status().json()["token"]
        response = client.post("inspections", params={"synthetic_seed": truth["seed"]},
                               headers={"X-MicroSight-Token": token},
                               files={k: (k + ".png", (folder / f"{v}.png").read_bytes())
                                      for k, v in [("reference", "reference"), ("sample", "defect")]})
        result = response.raise_for_status().json()
        path = "inspections/" + result["id"]
        assert response.status_code == 201 and result["verdict"] == "NG"
        assert [d["bbox"] for d in result["defects"]] == truth["truth_xyxy_half_open"]["defect"]
        assert client.get(path).json() == result
        for name in result["artifacts"].values():
            image = client.get(path + "/" + name).raise_for_status()
            assert image.content == Path("data/outputs/a1", result["id"], name).read_bytes()
        print("PASS synthetic multipart, NG, JSON + 6 PNG", result["id"], flush=True)
        return result["id"]


def check_gallery_pixels(uid):
    # Independent of the browser crop calculation, compare with the archived A1 layers.
    folder = Path("data/outputs/a1", uid)
    def layer(name, origin):
        x, y = origin
        with Image.open(folder / (name + ".png")) as image:
            return image.crop((x, y, x+224, y+144)).convert("RGB")

    def check(name, expected):
        with Image.open(f"data/cache/a52-{name}.png") as actual:
            assert actual.size == expected.size
            assert actual.convert("RGB").tobytes() == expected.tobytes(), name

    a, b = (15, 132), (316, 383)
    check("reference", layer("reference", a))
    check("sample", layer("sample", a))
    check("diff", layer("diff", a))
    check("second-reference", layer("reference", b))
    for name, right, origin in (("split", "sample", a), ("second-diff", "diff", b)):
        expected = layer(right, origin)
        expected.paste(layer("reference", origin).crop((0, 0, 76, 144)))
        check(name, expected)
    # OpenCV draws a thicker black keyline than Canvas. Compare the yellow bbox itself.
    with Image.open("data/cache/a52-box.png") as shot:
        colors = list(shot.convert("RGB").get_flattened_data())
        overlay = layer("overlay", b)
        assert shot.size == overlay.size
        yellow = (255, 220, 0)
        assert colors.count(yellow) > 0
        assert [c == yellow for c in colors] == [c == yellow for c in overlay.get_flattened_data()]
    print("PASS Gallery A1 vs 6 full RGB crops (224x144) and yellow box pixels", flush=True)


def run(first):
    start = time.perf_counter()
    child = subprocess.Popen(["scripts/start.sh"])
    try:
        for _ in range(120):
            if child.poll() is not None:
                raise RuntimeError("启动失败，检查端口和日志")
            if state.exists() and state.read_text() == str(child.pid):
                try:
                    get_health()
                    break
                except OSError:
                    pass
            time.sleep(.05)
        else:
            raise TimeoutError("health")
        print("start to health (ms)", round((time.perf_counter()-start)*1000), flush=True)
        with urlopen(base, timeout=2) as r:
            assert "MicroSight" in r.read().decode()
        browser_env = dict(os.environ, SMOKE_PID=str(child.pid))
        if first:
            assert subprocess.run(["scripts/start.sh"]).returncode == 1
            assert state.read_text() == str(child.pid)
            print("PASS occupied port, original service retained", flush=True)
            uid = check_inspection()
            subprocess.run(["scripts/npm.sh", "run", "e2e"], check=True,
                           env={**browser_env, "A1_ID": uid})
            check_gallery_pixels(uid)
            ms = []
            for _ in range(30):
                start = time.perf_counter()
                get_health()
                ms.append((time.perf_counter()-start)*1000)
            ms.sort()
            print("health n=30 p50/p95 ms", *(round(ms[math.ceil(p*30)-1], 3) for p in (.5,.95)))
            rss = subprocess.check_output(["ps", "-o", "rss=", "-p", str(child.pid)])
            print("server RSS KiB", int(rss), flush=True)
        else:
            subprocess.run(["scripts/npm.sh", "run", "e2e"], check=True,
                           env={**browser_env, "A32_RESTART": "1"})
            verify_storage()
        subprocess.run(["scripts/stop.sh"], check=True)
        assert child.wait(timeout=5) == 0 and not state.exists()
    finally:
        if child.poll() is None:
            child.terminate()
            child.wait(timeout=6)


def verify_storage():
    saved = json.loads(Path("data/cache/a34-review.json").read_text())
    original = saved["original"]
    uid = original["id"]
    with sqlite3.connect("file:data/db/reviews.sqlite3?mode=ro", uri=True) as db:
        db.row_factory = sqlite3.Row
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        assert db.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
        ids = {r[0] for r in db.execute("SELECT id FROM inspections")}
        output = Path("data/outputs/a1")
        assert ids == {p.name for p in output.iterdir()}
        used = sum(p.stat().st_size for p in output.glob("*/*") if p.is_file())
        print("Smoke only: inspections", len(ids), "A1 bytes", used)
        row = db.execute("SELECT * FROM inspections WHERE id=?", (uid,)).fetchone()
        assert json.loads(row["snapshot"]) == original
        assert json.loads((Path("data")/row["result_path"]).read_text()) == original
        rows = db.execute("SELECT * FROM reviews WHERE inspection_id=? ORDER BY revision DESC", (uid,))
        assert [dict(item) for item in rows] == saved["records"]
    db.close()
    report = json.loads(Path("data/cache/a34-report.json").read_text())
    assert report["inspection"] == original and report["reviews"] == saved["records"]
    with Path("data/cache/a34-report.csv").open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    assert all(row["inspection_id"] == uid for row in rows)
    assert [row["row_type"] for row in rows] == ["inspection","defect","defect","review","review"]
    assert rows[0]["verdict"] == original["verdict"] and rows[0]["latest_decision"] == "accept"
    for row, defect in zip(rows[1:3], original["defects"], strict=True):
        assert [int(row[k]) for k in ("x1","y1","x2","y2")] == defect["bbox"]
        assert int(row["area_px"]) == defect["area_px"]
    for row, review in zip(rows[3:], saved["records"], strict=True):
        assert all(row[key] == str(value) for key,value in review.items())
    print("PASS downloaded CSV rows + JSON vs original, SQLite snapshot and reviews")
    with Image.open("data/cache/a34-sample-1x.png") as shot, Image.open(
            "data/samples/a1/pcb-pair-2/2401/defect.png") as expected:
        assert shot.convert("RGB").tobytes() == expected.convert("RGB").tobytes()
    print("PASS SQLite WAL, integrity, foreign keys, result snapshot, 2 reviews, 1:1 RGB")


run(True)
run(False)
print("PASS stop + restart + stop")
