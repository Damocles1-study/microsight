"""Download one registered inspection with its complete review history."""
import csv
from io import StringIO
import json
from typing import Literal
import unicodedata
from uuid import UUID

from fastapi import APIRouter, Query, Response
from pydantic import BaseModel, computed_field

from .inspections import review_target
from ..storage import reviews
from ..vision.inspection import Problem, Result

router = APIRouter(prefix="/api/v1")


class Report(BaseModel):
    schema_version: Literal[1] = 1
    inspection: Result
    reviews: list[reviews.Review]

    @computed_field
    @property
    def review_revision(self) -> int:
        return len(self.reviews)

    @computed_field
    @property
    def latest_decision(self) -> str | None:
        return self.reviews[0].decision if self.reviews else None


def safe_cell(value):
    # CSV quoting protects delimiters but cannot force spreadsheet text mode.
    if isinstance(value, str):
        for char in value:
            if char.isspace() or unicodedata.category(char) in ("Cf", "Cc"):
                continue
            if char in "=+-@＝＋－＠":
                return "'" + value
            break
    return value


def csv_bytes(report: Report) -> bytes:
    r = report.inspection
    summary = dict(schema_version=report.schema_version, verdict=r.verdict, reason=r.reason,
                   defect_count=len(r.defects), review_revision=report.review_revision,
                   latest_decision=report.latest_decision, inspected_at=r.created_at.isoformat(),
                   engine_version=r.engine_version, source_type=r.source_type,
                   declared_seed=r.declared_seed, width=r.width, height=r.height,
                   reference_sha256=r.sha256["reference"], sample_sha256=r.sha256["sample"],
                   **r.config.model_dump(), coordinates=r.coordinates, registration=r.registration,
                   sample_to_reference=json.dumps(r.sample_to_reference),
                   preprocess_ms=r.preprocess_ms, algorithm_ms=r.algorithm_ms)
    fields = ["row_type", "inspection_id", *summary,
              "defect_index", "x1", "y1", "x2", "y2", "area_px", "direction", "score", "score_type", "label",
              "revision", "decision", "note", "created_at", "request_id"]
    output = StringIO(newline="")
    writer = csv.DictWriter(output, fieldnames=fields, quoting=csv.QUOTE_ALL)
    writer.writeheader()

    def row(kind, **values):
        writer.writerow({"row_type": kind, "inspection_id": r.id,
                         **{key: safe_cell(value) for key, value in values.items()}})

    row("inspection", **summary)
    for index, defect in enumerate(r.defects, 1):
        x1, y1, x2, y2 = defect.bbox
        row("defect", defect_index=index, x1=x1, y1=y1, x2=x2, y2=y2,
            **defect.model_dump(exclude={"bbox"}))
    for item in report.reviews:
        row("review", **item.model_dump(mode="json", exclude={"inspection_id"}))
    return output.getvalue().encode("utf-8-sig")


@router.get("/reports/{uid}", response_model=Report, responses={
    200: {"content": {"text/csv": {"schema": {"type": "string"}}}},
    409: {"description": "归档或复判版本不一致"},
})
def download(uid: UUID, format: Literal["json", "csv"] = "json",
             expected_revision: int | None = Query(None, ge=0)):
    result = review_target(uid)
    records = reviews.history(result, require_registered=True)
    if any(item.revision != len(records)-i for i, item in enumerate(records)):
        raise Problem("invalid_history", "复判版本不连续，无法导出", 409)
    report = Report(inspection=result, reviews=records)
    if expected_revision is not None and expected_revision != report.review_revision:
        raise Problem("stale_review", "复判记录已变化，请重新读取并核对后再导出", 409)
    name = f"microsight-{uid.hex}-r{report.review_revision}.{format}"
    if format == "csv":
        body, mime = csv_bytes(report), "text/csv"
    else:
        body, mime = report.model_dump_json(indent=2) + "\n", "application/json"
    return Response(body, media_type=mime, headers={"Content-Disposition": f'attachment; filename="{name}"'})
