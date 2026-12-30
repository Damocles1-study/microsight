"""Small ordered review sets. Only membership is new, opinions belong to inspections."""
from datetime import datetime, timezone
from secrets import compare_digest
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator

from .inspections import TOKEN, review_target
from ..storage.reviews import check_snapshot, connection, database
from ..vision.inspection import Problem, Result

router = APIRouter(prefix="/api/v1/batches")


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    inspection_ids: list[UUID] = Field(min_length=2, max_length=12)

    @field_validator("inspection_ids")
    @classmethod
    def distinct(cls, ids):
        if len(set(ids)) != len(ids):
            raise ValueError("duplicate inspection")
        return ids


class Batch(BaseModel):
    id: str
    created_at: datetime
    size: int


class Candidate(BaseModel):
    id: str
    created_at: datetime
    source_type: Literal["synthetic", "unspecified"]
    threshold: int
    latest_decision: Literal["accept", "reject", "pending"] | None
    revision: int


class Library(BaseModel):
    inspections: list[Candidate]
    batches: list[Batch]


class Member(Candidate):
    verdict: Literal["OK", "NG", "REVIEW", "ERROR"]
    error: str | None


class Summary(Batch):
    items: list[Member]
    algorithm: dict[str, int]
    human: dict[str, int]
    remaining: int
    complete: bool


def candidate(db, result):
    row = db.execute("""SELECT revision,decision FROM reviews WHERE inspection_id=?
                        ORDER BY revision DESC LIMIT 1""", (result.id,)).fetchone()
    return Candidate(id=result.id, created_at=result.created_at, source_type=result.source_type,
                     threshold=result.config.threshold, revision=row["revision"] if row else 0,
                     latest_decision=row["decision"] if row else None)


@router.get("")
def library() -> Library:
    if not database().exists() and not database().is_symlink():
        return Library(inspections=[], batches=[])
    with connection(readonly=True) as db:
        db.execute("BEGIN")
        rows = db.execute("SELECT snapshot FROM inspections ORDER BY rowid DESC LIMIT 50")
        inspections = [candidate(db, Result.model_validate_json(r[0])) for r in rows]
        batches = []
        if db.execute("PRAGMA user_version").fetchone()[0] == 2:
            batches = db.execute("SELECT * FROM batches ORDER BY rowid DESC LIMIT 20").fetchall()
        return Library(inspections=inspections, batches=[Batch(**r) for r in batches])


def members(db, uid):
    return [r[0] for r in db.execute(
        "SELECT inspection_id FROM batch_items WHERE batch_id=? ORDER BY position", (uid,))]


@router.post("", status_code=201)
def create(item: Selection, x_microsight_token: Annotated[str, Header()] = "") -> Batch:
    if not compare_digest(x_microsight_token.encode(), TOKEN.encode()):
        raise Problem("forbidden", "需要当前本机服务的会话令牌", 403)
    uid = item.request_id.hex
    ids = [i.hex for i in item.inspection_ids]
    # Hash original files outside the write lock.
    results = [review_target(i) for i in item.inspection_ids]
    with connection() as db:
        db.execute("BEGIN IMMEDIATE")
        previous = db.execute("SELECT * FROM batches WHERE id=?", (uid,)).fetchone()
        if previous:
            if members(db, uid) != ids:
                raise Problem("duplicate_request", "该编号已用于其他批次", 409)
            return Batch(**previous)
        for result in results:
            check_snapshot(db, result, insert=False, require_registered=True)
        batch = Batch(id=uid, created_at=datetime.now(timezone.utc), size=len(ids))
        db.execute("INSERT INTO batches VALUES (:id,:created_at,:size)", batch.model_dump(mode="json"))
        db.executemany("INSERT INTO batch_items VALUES (?,?,?)",
                       [(uid, index, key) for index, key in enumerate(ids)])
        return batch


@router.get("/{uid}/summary")
def summary(uid: UUID) -> Summary:
    if not database().exists():
        raise HTTPException(404)
    with connection(readonly=True) as db:
        db.execute("BEGIN")
        if db.execute("PRAGMA user_version").fetchone()[0] < 2:
            raise HTTPException(404)
        batch = db.execute("SELECT * FROM batches WHERE id=?", (uid.hex,)).fetchone()
        if not batch:
            raise HTTPException(404)
        keys = members(db, uid.hex)
        if len(keys) != batch["size"]:
            raise Problem("broken_batch", "批次成员不完整", 409)
        items = []
        algorithm = dict.fromkeys(("OK", "NG", "REVIEW", "ERROR"), 0)
        human = dict.fromkeys(("unreviewed", "pending", "accept", "reject"), 0)
        for key in keys:
            row = db.execute("SELECT snapshot FROM inspections WHERE id=?", (key,)).fetchone()
            if not row:
                raise Problem("broken_batch", "缺少批次成员的检测记录", 409)
            result = Result.model_validate_json(row[0])
            if result.id != key:
                raise Problem("broken_batch", "批次成员编号不一致", 409)
            entry = candidate(db, result)
            try:
                check_snapshot(db, review_target(UUID(key)), insert=False, require_registered=True)
                verdict, error = result.verdict, None
            except (Problem, HTTPException):
                verdict, error = "ERROR", "原图或检测归档无法核实，请检查本机文件"
            items.append(Member(**entry.model_dump(), verdict=verdict, error=error))
            algorithm[verdict] += 1
            human[entry.latest_decision or "unreviewed"] += 1
        remaining = human["unreviewed"] + human["pending"]
        return Summary(**batch, items=items, algorithm=algorithm, human=human, remaining=remaining,
                       complete=remaining == 0 and not algorithm["ERROR"])
