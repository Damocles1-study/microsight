import csv
import io
from uuid import uuid4

import pytest

from backend.app.storage import reviews
from backend.app.vision import inspection
from backend.tests.test_a32 import call, entry, history, inspect, isolated, pair, save


def download(uid, fmt="json", **params):
    response = call("GET", f"reports/{uid}", params={"format": fmt, **params})
    assert response.headers["cache-control"] == "no-store"
    if response.is_error:
        assert "content-disposition" not in response.headers
        assert response.json()["request_id"] == response.headers["x-request-id"]
    return response


def table(response):
    assert response.headers["content-type"] == "text/csv; charset=utf-8"
    assert response.content.startswith(b"\xef\xbb\xbf")
    return list(csv.DictReader(io.StringIO(response.content.decode("utf-8-sig"), newline="")))


@pytest.mark.parametrize("sample,threshold,verdict", [("clean", 35, "OK"), ("defect", 132, "REVIEW")])
def test_no_reviews_or_boxes(pair, sample, threshold, verdict):
    original = inspect(pair, sample, threshold)
    uid = original["id"]
    response = call("GET", f"reports/{uid}")
    assert response.headers["content-disposition"] == f'attachment; filename="microsight-{uid}-r0.json"'
    assert response.json() == dict(schema_version=1, inspection=original, reviews=[],
                                   review_revision=0, latest_decision=None)
    row, = table(download(uid, "csv", expected_revision=0))
    assert row["row_type"] == "inspection" and row["verdict"] == verdict
    assert row["reason"] == (original["reason"] or "")
    assert row["defect_count"] == row["review_revision"] == "0"
    assert row["latest_decision"] == ""
    assert save(entry(uid, decision="accept")).status_code == 201
    assert download(uid).json()["inspection"] == original


def test_export_history_and_csv_escaping(pair):
    original = inspect(pair)
    uid = original["id"]
    notes = ['中文,"引号"\r\n第二行', '=1+1', '+2', '-1', '@test', '\ufeff\t =3', '＋3', '\u200b＠x']
    for i, note in enumerate(notes):
        item = entry(uid, decision="reject" if i else "pending", note=note, expected_revision=i)
        assert save(item).status_code == 201
    records = history(uid).json()
    other = inspect(pair)["id"]
    assert not download(other).json()["reviews"]
    assert download(uid, "csv", expected_revision=1).json()["code"] == "stale_review"
    data = download(uid, expected_revision=len(notes))
    assert data.headers["content-type"] == "application/json"
    assert data.json() == dict(schema_version=1, inspection=original, reviews=records,
                               review_revision=len(notes), latest_decision="reject")
    response = download(uid, "csv")
    assert response.headers["content-disposition"] == f'attachment; filename="microsight-{uid}-r8.csv"'
    rows = table(response)
    assert all(r["inspection_id"] == uid and None not in r for r in rows)
    assert [r["row_type"] for r in rows] == ["inspection", "defect", "defect"] + ["review"]*8
    assert rows[0]["verdict"] == "NG" and rows[0]["latest_decision"] == "reject"
    assert rows[0]["threshold"] == "35" and rows[0]["sample_sha256"] == original["sha256"]["sample"]
    for row, defect in zip(rows[1:3], original["defects"], strict=True):
        assert [int(row[k]) for k in ("x1","y1","x2","y2")] == defect["bbox"]
        assert float(row["score"]) == defect["score"] and row["score_type"] == defect["score_type"]
    assert [r["note"] for r in rows[3:]] == ["'" + s for s in notes[:0:-1]] + notes[:1]
    assert [r["request_id"] for r in rows[3:]] == [r["request_id"] for r in records]
    assert download(uid, "csv").content == response.content and history(uid).json() == records
    assert str(inspection.OUTPUT) not in data.text + response.text


def test_report_contract_and_access():
    schema = call("GET", "openapi.json").json()["paths"]["/api/v1/reports/{uid}"]
    assert set(schema["get"]["responses"]["200"]["content"]) == {"application/json", "text/csv"}
    uid = uuid4().hex
    assert download(uid).status_code == 404
    assert download(uid, "../csv").status_code == 422
    assert download(uid, expected_revision=-1).status_code == 422
    assert download("invalid").status_code == 422
    assert call("GET", f"reports/{uid}", headers={"Origin": "null"}).status_code == 403
    assert call("POST", f"reports/{uid}").status_code == 405


def test_fail_closed_on_changed_files_or_missing_database(pair):
    uid = inspect(pair)["id"]
    assert save(entry(uid)).status_code == 201
    folder = inspection.OUTPUT / uid
    record = folder / "result.json"
    original = record.read_bytes()
    record.write_bytes(original.replace(b'"NG"', b'"OK"'))
    assert download(uid, "csv").json()["code"] == "inspection_changed"
    record.write_bytes(original)
    sample = folder / "sample.png"
    sample.write_bytes(pair["clean"])
    assert download(uid).json()["code"] == "source_changed"
    sample.unlink()
    assert download(uid).status_code == 404
    sample.write_bytes(pair["defect"])
    db = reviews.database()
    db.rename(db.with_suffix(".old"))
    assert download(uid).status_code == 503
    assert not db.exists()
    with reviews.connection():
        pass
    assert download(uid).json()["code"] == "missing_snapshot"
    db.write_bytes(b"corrupt")
    assert download(uid, "csv").status_code == 503
