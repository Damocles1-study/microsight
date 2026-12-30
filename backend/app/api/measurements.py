from contextlib import contextmanager

import cv2
from fastapi import APIRouter, Query, Response
import numpy as np

from .inspections import BUSY
from ..measurement.experiment import Experiment, Group, SEED, generate, png, run
from ..vision.inspection import Problem

router = APIRouter(prefix="/api/v1/measurements")


@contextmanager
def cpu_slot():
    if not BUSY.acquire(blocking=False):
        raise Problem("busy", "本机正在计算，请稍后重试", 429)
    try:
        yield
    except (cv2.error, np.linalg.LinAlgError) as exc:
        raise Problem("measurement_failed", "图像处理或拟合失败", 500) from exc
    finally:
        BUSY.release()


@router.get("/{group}")
def experiment(group: Group, threshold: int | None = Query(None, ge=1, le=254)) -> Experiment:
    with cpu_slot():
        return run(group, threshold)


@router.get("/{group}/image.png", response_class=Response,
            responses={200: {"content": {"image/png": {}}}})
def pixels(group: Group, seed: int = Query(SEED, ge=SEED, le=SEED+4)):
    if seed != SEED and group != "noise":
        raise Problem("invalid_seed", "只有噪声组提供重复帧")
    with cpu_slot():
        image, _ = generate(group, seed)
        return Response(png(image), media_type="image/png")
