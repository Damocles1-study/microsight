import asyncio
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import sqlite3
from uuid import uuid4

import httpx
import pytest

from backend.app.main import app
from backend.app.storage import reviews
from backend.app.vision import inspection
from backend.app.vision.pcb import generate


def call(method, path, **options):
    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                     base_url="http://127.0.0.1:8131/api/v1/") as client:
            return await client.request(method, path, **options)
    return asyncio.run(run())


def headers():
    return {"X-MicroSight-Token": call("GET", "session").json()["token"]}


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setattr(inspection, "OUTPUT", tmp_path / "outputs/a1")


@pytest.fixture(scope="module")
def pair():
    return generate()[0]


def inspect(pair, sample="defect", threshold=35):
    r = call("POST", "inspections", headers=headers(),
             params=dict(threshold=threshold, synthetic_seed=2401),
             files={"reference": ("template.png", pair["reference"]), "sample": ("sample.png", pair[sample])})
    assert r.status_code == 201
    return r.json()


def entry(uid, **kwargs):
    return dict(inspection_id=uid, request_id=uuid4().hex, expected_revision=0,
                decision="pending", note="核对像素") | kwargs


def save(body):
    return call("POST", "reviews", headers=headers(), json=body)


def history(uid):
    return call("GET", "reviews", params={"inspection_id": uid})


@pytest.mark.parametrize("sample,threshold,expected", [
    ("clean", 35, "OK"), ("defect", 35, "NG"), ("defect", 132, "REVIEW")
])
def test_append_and_correct(pair, sample, threshold, expected):
    original = inspect(pair, sample, threshold)
    uid = original["id"]
    folder = inspection.OUTPUT / uid

    def files():
        return {p.name: sha256(p.read_bytes()).digest() for p in folder.iterdir()}

    before = files()
    assert original["verdict"] == expected and history(uid).json() == []
    item = entry(uid, note="  中文\n复核 ' ?  ")
    first = save(item)
    assert first.status_code == 201 and first.json()["note"] == "中文\n复核 ' ?"
    assert save(item).json() == first.json()
    assert save(item | {"note": "修改"}).status_code == 409
    assert save(entry(uid)).status_code == 409
    second = save(entry(uid, expected_revision=1, decision="reject")).json()
    third = save(entry(uid, expected_revision=2, decision="accept")).json()
    assert history(uid).json() == [third, second, first.json()]
    assert third["revision"] == 3
    assert call("GET", "inspections/" + uid).json() == original
    assert before == files() and len(before) == 7
    with reviews.connection() as db:
        assert db.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
        assert db.execute("PRAGMA foreign_keys").fetchone()[0] == 1
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        row = db.execute("SELECT * FROM inspections").fetchone()
        assert row["result_path"] == f"outputs/a1/{uid}/result.json"
        assert json.loads(row["snapshot"]) == original
        for query in ("DELETE FROM reviews", "UPDATE reviews SET note='改写'",
                      "UPDATE inspections SET verdict='OK'", "DELETE FROM inspections"):
            with pytest.raises(sqlite3.IntegrityError):
                db.execute(query)


def test_scope_conflicts_and_isolation(pair):
    a,b = [inspect(pair)["id"] for _ in range(2)]
    with ThreadPoolExecutor(2) as pool:
        responses = list(pool.map(save, [entry(a), entry(a)]))
    assert sorted(r.status_code for r in responses) == [201,409]
    assert len(history(a).json()) == 1 and history(b).json() == []
    assert save(entry(b,request_id=history(a).json()[0]["request_id"])).status_code == 409
    assert history(b).json() == []


def test_access_schema_and_errors():
    body = entry(uuid4().hex)
    assert set(call("GET", "openapi.json").json()["paths"]["/api/v1/reviews"]) == {"get","post"}
    assert call("POST", "reviews", json=body).status_code == 403
    assert call("POST", "reviews", headers=headers() | {"Origin": "null"}, json=body).status_code == 403
    assert call("DELETE", "reviews").status_code == 405
    assert history(body["inspection_id"]).status_code == 404
    assert save(body).status_code == 404
    for invalid in ({"note":"字"*301}, {"decision":"OK"}, {"verdict":"NG"}, {"expected_revision":-1},
                    {"inspection_id":"../"}, {"request_id":"invalid"}, {"note":"a\x00b"}):
        r = save(body | invalid)
        assert r.status_code == 422 and r.json()["request_id"] == r.headers["x-request-id"]
    assert save(body | {"note":"x"*8192}).status_code == 413
    assert not reviews.database().exists()


def test_changed_evidence(pair):
    uid = inspect(pair)["id"]
    folder = inspection.OUTPUT / uid
    result = folder / "result.json"
    original = result.read_bytes()
    result.write_bytes(original.replace(b'"NG"',b'"OK"'))
    assert save(entry(uid)).status_code == history(uid).status_code == 409
    result.write_bytes(original)
    (folder/"sample.png").write_bytes(pair["clean"])
    assert save(entry(uid)).json()["code"] == "source_changed"
    assert history(uid).status_code == 409


def test_corrupt_or_linked_database(pair):
    uid = inspect(pair)["id"]
    path = reviews.database()
    old = path.rename(path.with_suffix(".old"))
    path.symlink_to(old)
    assert save(entry(uid)).status_code == 503
    path.unlink()
    path.write_bytes(b"invalid")
    r = history(uid)
    assert r.status_code == 503 and str(path) not in r.text
    assert save(entry(uid)).status_code == 503
    assert path.read_bytes() == b"invalid"


def test_legacy_file_only_and_rollback(pair):
    from io import BytesIO
    from backend.app.vision.baseline import Config

    result = inspection.inspect_pair(BytesIO(pair["reference"]), BytesIO(pair["defect"]), Config(), 2401)
    uid = result.id
    assert not reviews.database().exists()
    assert save(entry(uid, expected_revision=1)).status_code == 409
    with reviews.connection() as db:
        assert db.execute("SELECT count(*) FROM inspections").fetchone()[0] == 0
    assert history(uid).json() == []
    assert save(entry(uid, decision="reject")).status_code == 201
    assert history(uid).json()[0]["decision"] == "reject"
