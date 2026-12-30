"""Read-only, fixed synthetic PCB pair. No inspection ID, archive or review."""
from base64 import b64encode
from functools import lru_cache
from hashlib import sha256
from io import BytesIO
from typing import Literal

import cv2
from fastapi import APIRouter, Response
from pydantic import BaseModel

from .inspections import BUSY
from ..vision import inspection, pcb
from ..vision.baseline import Config, Defect, VERSION
from ..vision.inspection import Problem

router = APIRouter()


@lru_cache(maxsize=1)
def demo_pair():
    images, _ = pcb.generate()
    return images["reference"], images["defect"]


@router.get("/specimen/pair/reference.png", include_in_schema=False)
def demo_reference():
    return Response(demo_pair()[0], media_type="image/png")


@router.get("/specimen/pair/defect.png", include_in_schema=False)
def demo_sample():
    return Response(demo_pair()[1], media_type="image/png")


class Comparison(BaseModel):
    source_type: Literal["synthetic"] = "synthetic"
    generator: str = pcb.VERSION
    seed: int = pcb.SEED
    engine_version: str = VERSION
    config: Config
    verdict: Literal["OK", "NG", "REVIEW"]
    reason: str | None
    defects: list[Defect]
    sha256: dict[str, str]
    diff_png: str


@router.get("/api/v1/gallery/difference")
def difference() -> Comparison:
    if not BUSY.acquire(blocking=False):
        raise Problem("busy", "本机正在计算，请稍后重试", 429)
    try:
        reference, sample = demo_pair()
        _, ref = inspection.decode(BytesIO(reference))
        _, gray = inspection.decode(BytesIO(sample))
        config = Config()
        result = inspection.ENGINE.inspect(ref, gray, config)
        success, png = cv2.imencode(".png", result.diff)
        if not success:
            raise Problem("encoding_failed", "无法生成差分图", 500)
        return Comparison(config=config, verdict=result.verdict, reason=result.reason,
                          defects=result.defects, diff_png=b64encode(png).decode("ascii"),
                          sha256={"reference": sha256(reference).hexdigest(),
                                  "sample": sha256(sample).hexdigest(), "diff": sha256(png).hexdigest()})
    except (cv2.error, OSError) as exc:
        raise Problem("comparison_failed", "无法计算合成图差异", 500) from exc
    finally:
        BUSY.release()
