"""Single-inspection metadata and append-only human review history."""
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import sqlite3
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from ..vision import inspection
from ..vision.inspection import Problem, Result


class Submission(BaseModel):
    model_config = ConfigDict(extra="forbid")
    inspection_id: UUID
    request_id: UUID
    expected_revision: int = Field(strict=True, ge=0, le=2147483647)
    decision: Literal["accept", "reject", "pending"]
    note: str = Field(default="", max_length=300)

    @field_validator("note")
    @classmethod
    def clean(cls, value):
        if "\x00" in value:
            raise ValueError("invalid note")
        return value.strip()


class Review(BaseModel):
    inspection_id: str
    request_id: str
    revision: int
    decision: Literal["accept", "reject", "pending"]
    note: str
    created_at: datetime


SCHEMA = """
CREATE TABLE IF NOT EXISTS inspections (
    id TEXT PRIMARY KEY NOT NULL,
    result_path TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    verdict TEXT NOT NULL CHECK(verdict IN ('OK','NG','REVIEW'))
);
CREATE TABLE IF NOT EXISTS reviews (
    inspection_id TEXT NOT NULL REFERENCES inspections(id),
    revision INTEGER NOT NULL CHECK(revision > 0),
    request_id TEXT NOT NULL UNIQUE,
    decision TEXT NOT NULL CHECK(decision IN ('accept','reject','pending')),
    note TEXT NOT NULL CHECK(length(note) <= 300),
    created_at TEXT NOT NULL,
    PRIMARY KEY(inspection_id,revision)
);
CREATE TABLE IF NOT EXISTS batches (
    id TEXT PRIMARY KEY NOT NULL,
    created_at TEXT NOT NULL,
    size INTEGER NOT NULL CHECK(size BETWEEN 2 AND 12)
);
CREATE TABLE IF NOT EXISTS batch_items (
    batch_id TEXT NOT NULL REFERENCES batches(id),
    position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 11),
    inspection_id TEXT NOT NULL REFERENCES inspections(id),
    PRIMARY KEY(batch_id,position),
    UNIQUE(batch_id,inspection_id)
);
"""
for table in ("inspections", "reviews", "batches", "batch_items"):
    for operation in ("UPDATE", "DELETE"):
        SCHEMA += f"""
CREATE TRIGGER IF NOT EXISTS prevent_{table}_{operation} BEFORE {operation} ON {table}
BEGIN SELECT RAISE(ABORT, 'append only'); END;
"""


def database():
    return inspection.OUTPUT.parents[1] / "db" / "reviews.sqlite3"


@contextmanager
def connection(*, readonly: bool = False):
    path = database()
    files = [path.with_name(path.name + ext) for ext in ("", "-wal", "-shm", "-journal")]
    try:
        if any(p.is_symlink() for p in [path.parent.parent, path.parent, *files]):
            raise Problem("unsafe_db", "复判数据库不允许软链接", 503)
        if not readonly:
            path.parent.mkdir(mode=0o700, exist_ok=True)
        target = path.resolve().as_uri() + "?mode=ro" if readonly else path
        with closing(sqlite3.connect(target, uri=readonly, timeout=2)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("PRAGMA recursive_triggers=ON")
            if db.execute("PRAGMA journal_mode" if readonly else "PRAGMA journal_mode=WAL").fetchone()[0] != "wal":
                raise Problem("wal_unavailable", "复判数据库无法启用 WAL", 503)
            version = db.execute("PRAGMA user_version").fetchone()[0]
            if version in (0, 1) and not readonly:
                db.executescript("BEGIN IMMEDIATE;\n" + SCHEMA + "PRAGMA user_version=2; COMMIT;")
            elif version not in (1, 2):
                raise Problem("db_version", "复判数据库版本不兼容", 503)
            with db:
                yield db
    except (OSError, sqlite3.Error, ValidationError) as exc:
        raise Problem("review_storage", "复判数据库不可用，请检查磁盘与权限后重试", 503) from exc


def check_snapshot(db, result: Result, *, insert: bool, require_registered: bool = False):
    stored = db.execute("SELECT snapshot, verdict FROM inspections WHERE id=?", (result.id,)).fetchone()
    snapshot = result.model_dump_json()
    if stored is None:
        if require_registered:
            raise Problem("missing_snapshot", "缺少检测登记，请核对复判数据库", 409)
        if insert:
            path = (inspection.OUTPUT / result.id / "result.json").relative_to(database().parents[1])
            db.execute("INSERT INTO inspections VALUES (?,?,?,?)",
                       (result.id, str(path), snapshot, result.verdict))
    elif stored["snapshot"] != snapshot or stored["verdict"] != result.verdict:
        raise Problem("inspection_changed", "检测记录与归档不一致，请核对本机存档", 409)


def register(result: Result):
    with connection() as db:
        db.execute("BEGIN IMMEDIATE")
        check_snapshot(db, result, insert=True)


def history(result: Result, *, require_registered: bool = False) -> list[Review]:
    with connection(readonly=require_registered) as db:
        db.execute("BEGIN")
        check_snapshot(db, result, insert=False, require_registered=require_registered)
        rows = db.execute("SELECT * FROM reviews WHERE inspection_id=? ORDER BY revision DESC",
                          (result.id,))
        return [Review(**row) for row in rows]


def append(result: Result, item: Submission) -> Review:
    if result.id != item.inspection_id.hex:
        raise Problem("wrong_inspection", "复判与检测编号不一致", 409)
    with connection() as db:
        db.execute("BEGIN IMMEDIATE")
        # Also supports file-only inspections from A3.1, without a directory scan.
        check_snapshot(db, result, insert=True)
        prior = db.execute("SELECT * FROM reviews WHERE request_id=?", (item.request_id.hex,)).fetchone()
        revision = item.expected_revision + 1
        if prior:
            record = Review(**prior)
            if (record.inspection_id, record.revision, record.decision, record.note) != (
                    result.id, revision, item.decision, item.note):
                raise Problem("duplicate_request", "请求编号已用于其他复判", 409)
            return record
        current = db.execute("SELECT coalesce(max(revision),0) FROM reviews WHERE inspection_id=?",
                             (result.id,)).fetchone()[0]
        if current != item.expected_revision:
            raise Problem("stale_review", "已有更新，请重新读取复判记录后再决定", 409)
        record = Review(inspection_id=result.id, request_id=item.request_id.hex,
                        decision=item.decision, note=item.note, revision=revision,
                        created_at=datetime.now(timezone.utc))
        db.execute("""INSERT INTO reviews VALUES
            (:inspection_id,:revision,:request_id,:decision,:note,:created_at)""",
                   record.model_dump(mode="json"))
        return record
