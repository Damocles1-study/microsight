"""Local, synchronous single-pair endpoint. Immutable results and separate human reviews."""
from hashlib import file_digest
from secrets import compare_digest, token_hex
from threading import Lock
from typing import Annotated
from uuid import UUID

import cv2
from fastapi import APIRouter, Header, HTTPException, Query, Request
from fastapi.responses import FileResponse
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile

from ..storage import reviews
from ..vision import inspection
from ..vision.baseline import Config
from ..vision.inspection import Problem, Result, inspect_pair

router = APIRouter(prefix="/api/v1")
TOKEN = token_hex(32)
BUSY = Lock()


@router.get("/session")
def session():
    return {"token": TOKEN}


PAIR_BODY = {"requestBody": {"required": True, "content": {"multipart/form-data": {
    "schema": {"type": "object", "required": ["reference", "sample"],
               "properties": {k: {"type": "string", "format": "binary"}
                              for k in ("reference", "sample")}}}}}}


@router.post("/inspections", status_code=201, openapi_extra=PAIR_BODY)
async def create(request: Request, x_microsight_token: Annotated[str, Header()] = "",
                 threshold: int = Query(35, ge=1, le=254), kernel: int = 3,
                 min_area: int = Query(12, ge=1, le=100000), synthetic_seed: int | None = None) -> Result:
    if not compare_digest(x_microsight_token.encode(), TOKEN.encode()):
        raise Problem("forbidden", "需要当前本机服务的会话令牌", 403)
    if kernel not in (1, 3, 5, 7):
        raise Problem("invalid_config", "形态学核须为 1、3、5 或 7")
    config = Config(threshold=threshold, kernel=kernel, min_area=min_area)
    length = request.headers.get("content-length", "")
    if not length.isascii() or not length.isdecimal() or len(length) > 15 or "transfer-encoding" in request.headers:
        raise Problem("length_required", "需要明确的 Content-Length", 411)
    if int(length) > inspection.MAX_BYTES * 2 + 65536:
        raise Problem("body_too_large", "请求体超过限额", 413)
    if request.headers.get("content-type", "").split(";")[0].lower() != "multipart/form-data":
        raise Problem("invalid_form", "需要 multipart/form-data", 415)
    if not BUSY.acquire(blocking=False):
        raise Problem("busy", "本机正在计算，请稍后重试", 429)
    try:
        async with request.form(max_files=2, max_fields=0) as form:
            ref, sample = form.get("reference"), form.get("sample")
            if not isinstance(ref, UploadFile) or not isinstance(sample, UploadFile):
                raise Problem("missing_pair", "需要 reference 和 sample 两个文件")
            result = await run_in_threadpool(inspect_pair, ref.file, sample.file, config, synthetic_seed)
            await run_in_threadpool(reviews.register, result)
            return result
    except (OSError, cv2.error) as exc:
        raise Problem("processing_failed", "处理失败，请检查本机磁盘与权限", 500) from exc
    finally:
        BUSY.release()


def artifact(uid: UUID, name: str):
    root = inspection.OUTPUT
    directory = root / uid.hex
    result = directory / "result.json"
    path = directory / name
    if (any(p.is_symlink() for p in (root.parent.parent, root.parent, root, directory, result, path))
            or not result.is_file() or not path.is_file()):
        raise HTTPException(404)
    return path


@router.get("/inspections/{uid}")
def read_result(uid: UUID) -> Result:
    try:
        result = Result.model_validate_json(artifact(uid, "result.json").read_bytes())
    except (ValidationError, OSError) as exc:
        raise Problem("invalid_result", "检测记录损坏或不可读", 500) from exc
    if result.id != uid.hex:
        raise Problem("invalid_result", "检测记录编号不一致", 500)
    return result


@router.get("/inspections/{uid}/{name}", response_class=FileResponse)
def layer(uid: UUID, name: str):
    if name not in {f"{key}.png" for key in inspection.LAYERS}:
        raise HTTPException(404)
    return FileResponse(artifact(uid, name), media_type="image/png")


def review_target(uid: UUID) -> Result:
    result = read_result(uid)
    try:
        for key in ("reference", "sample"):
            with artifact(uid, key + ".png").open("rb") as stream:
                if file_digest(stream, "sha256").hexdigest() != result.sha256.get(key):
                    raise Problem("source_changed", "原图摘要不匹配，请核对本机存档", 409)
    except OSError as exc:
        raise Problem("source_unavailable", "无法读取检测原图", 503) from exc
    return result


@router.get("/reviews")
def read_reviews(inspection_id: UUID) -> list[reviews.Review]:
    return reviews.history(review_target(inspection_id))


@router.post("/reviews", status_code=201)
def add_review(item: reviews.Submission, x_microsight_token: Annotated[str, Header()] = "") -> reviews.Review:
    if not compare_digest(x_microsight_token.encode(), TOKEN.encode()):
        raise Problem("forbidden", "需要当前本机服务的会话令牌", 403)
    return reviews.append(review_target(item.inspection_id), item)
