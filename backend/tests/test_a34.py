import sqlite3
from uuid import uuid4

import pytest

from backend.app.storage import reviews
from backend.app.vision import inspection
from backend.tests.test_a32 import call, entry, headers, inspect, isolated, pair, save


def create(ids, key=None):
    return call("POST", "batches", headers=headers(),
                json=dict(request_id=key or uuid4().hex, inspection_ids=ids))


def summary(key):
    return call("GET", f"batches/{key}/summary").raise_for_status().json()


def test_selection_access_and_empty():
    assert call("GET", "batches").json() == {"inspections": [], "batches": []}
    key, other = uuid4().hex, uuid4().hex
    body = dict(request_id=key, inspection_ids=[key, other])
    assert call("POST", "batches", json=body).status_code == 403
    assert call("POST", "batches", headers=headers() | {"Origin": "null"}, json=body).status_code == 403
    assert call("POST", "batches", headers=headers(), json=body | {"pad": "x"*8192}).status_code == 413
    for ids in ([], [key], [key, str(uuid4()), key], [key, "../"],
                [uuid4().hex for _ in range(13)]):
        assert create(ids).status_code == 422
    assert create([key, other]).status_code == 404
    assert call("GET", f"batches/{key}/summary").status_code == 404
    assert not reviews.database().exists()


def test_v1_upgrade_idempotence_order_and_isolation(pair):
    a, b, c = [inspect(pair)["id"] for _ in range(3)]
    assert save(entry(a, decision="accept")).status_code == 201
    with reviews.connection() as db:
        db.executescript("DROP TABLE batch_items; DROP TABLE batches; PRAGMA user_version=1;")
    library = call("GET", "batches").json()
    assert library["batches"] == [] and library["inspections"][-1]["latest_decision"] == "accept"
    key = uuid4().hex
    first = create([b, a], key)
    assert first.status_code == 201 and create([b, a], key).json() == first.json()
    assert create([a, b], key).status_code == 409
    assert call("GET", "batches").json()["batches"] == [first.json()]
    other = create([a, c]).json()["id"]
    assert save(entry(b, decision="reject")).status_code == 201
    data = summary(key)
    assert [i["id"] for i in data["items"]] == [b, a]
    assert data["complete"] and not summary(other)["complete"]
    with reviews.connection() as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 2
        for q in ("DELETE FROM batches", "UPDATE batch_items SET position=0"):
            with pytest.raises(sqlite3.IntegrityError):
                db.execute(q)


def test_summary_latest_only_and_evidence_errors(pair):
    a = inspect(pair)["id"]
    b = inspect(pair, "clean")["id"]
    c = inspect(pair, "defect", 132)["id"]
    key = create([a, b, c]).json()["id"]
    assert save(entry(a, decision="reject")).is_success
    assert save(entry(b, decision="accept")).is_success
    assert save(entry(c)).is_success
    data = summary(key)
    assert data["algorithm"] == dict(OK=1, NG=1, REVIEW=1, ERROR=0)
    assert data["human"] == dict(accept=1, reject=1, pending=1, unreviewed=0)
    assert data["remaining"] == 1 and not data["complete"]
    assert save(entry(c, decision="reject", expected_revision=1)).is_success
    assert summary(key)["complete"] and summary(key)["human"]["reject"] == 2
    (inspection.OUTPUT/b/"sample.png").write_bytes(pair["defect"])
    assert create([a, b]).status_code == 409
    data = summary(key)
    assert data["algorithm"] == dict(OK=0, NG=1, REVIEW=1, ERROR=1)
    assert data["items"][1]["error"] and not data["complete"]
    assert len(call("GET", "batches").json()["batches"]) == 1
