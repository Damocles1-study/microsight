"""Shared CLI/HTTP boundary for a single immutable pair and its derived layers."""
from dataclasses import dataclass
from datetime import datetime, timezone
from hashlib import sha256
from io import BytesIO
import os
from pathlib import Path
import shutil
import stat
from struct import error as StructError
from zlib import error as ZlibError
from time import perf_counter
from typing import BinaryIO, Literal
from uuid import uuid4

import cv2
import numpy as np
from PIL import Image
from pydantic import BaseModel

from .baseline import AbsDiff, Config, Defect, VERSION, VisionEngine

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / "data/outputs/a1"
OUTPUT_LIMIT = 500_000_000
DISK_FLOOR = 25_000_000_000
MAX_BYTES = int(os.getenv("MICROSIGHT_MAX_BYTES", "20000000"))
MAX_PIXELS = int(os.getenv("MICROSIGHT_MAX_PIXELS", "24000000"))
if not (0 < MAX_BYTES <= 20_000_000 and 0 < MAX_PIXELS <= 24_000_000):
    raise ValueError("输入限额超出 A1 安全范围")
LAYERS = ("reference", "sample", "diff", "heatmap", "mask", "overlay")
ENGINE: VisionEngine = AbsDiff()


class Problem(Exception):
    def __init__(self, code: str, message: str, status: int = 422):
        super().__init__(message)
        self.code, self.status = code, status


class Result(BaseModel):
    id: str
    created_at: datetime
    engine_version: str = VERSION
    source_type: Literal["synthetic", "unspecified"]
    declared_seed: int | None
    sha256: dict[str, str]
    width: int
    height: int
    coordinates: str = "sample px, top-left, x right y down, xyxy half-open"
    registration: str = "none"
    sample_to_reference: tuple[tuple[int, ...], ...] = ((1, 0, 0), (0, 1, 0), (0, 0, 1))
    config: Config
    verdict: Literal["OK", "NG", "REVIEW"]
    reason: str | None
    defects: list[Defect]
    preprocess_ms: float
    algorithm_ms: float
    artifacts: dict[str, str]


def decode(stream: BinaryIO) -> tuple[bytes, np.ndarray]:
    data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise Problem("file_too_large", "单图超过字节上限", 413)
    if data[8:16] != b"\x00\x00\x00\x0dIHDR" or not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise Problem("invalid_png", "需要完整的 PNG 图像")
    width, height = (int.from_bytes(data[i:i+4], "big") for i in (16, 20))
    if width * height > MAX_PIXELS or max(width, height) > 16384:
        raise Problem("pixel_limit", "图像超过像素或边长上限", 413)
    try:
        with Image.open(BytesIO(data), formats=["PNG"]) as im:
            if (data[24] != 8 or im.mode not in ("RGB", "L") or im.is_animated
                    or "transparency" in im.info):
                raise Problem("unsupported_image", "仅接受无透明、无旋转的单帧 8 位灰度或 RGB PNG")
            im.verify()
        if not data.endswith(b"\x00\x00\x00\x00IEND\xaeB`\x82"):
            raise ValueError("IEND")
        with Image.open(BytesIO(data), formats=["PNG"]) as im:
            if im.getexif().get(274, 1) != 1:
                raise Problem("unsupported_image", "不支持带方向变换的 PNG")
            gray = np.array(im.convert("L"))
    except (OSError, ValueError, SyntaxError, IndexError, StructError, ZlibError, Image.DecompressionBombError) as exc:
        raise Problem("invalid_png", "PNG 损坏或解码失败") from exc
    return data, gray


@dataclass(frozen=True)
class Quota:
    used: int
    free: int
    allowance: int

    @property
    def archive_margin(self) -> int:
        return OUTPUT_LIMIT - self.used - self.allowance

    @property
    def disk_margin(self) -> int:
        return self.free - DISK_FLOOR - self.allowance

    @property
    def blocked_by(self) -> str:
        reasons = []
        if self.archive_margin < 0:
            reasons.append("A1 归档配额不足")
        if self.disk_margin < 0:
            reasons.append("磁盘余量不足")
        return "、".join(reasons)


def checked_stat(path: Path):
    info = path.lstat()
    if stat.S_ISLNK(info.st_mode):
        raise Problem("unsafe_output", "输出目录及归档文件不允许软链接", 500)
    return info


def quota() -> Quota:
    """Read logical file sizes without creating a missing output tree."""
    volume = OUTPUT.parents[2]
    for path in (OUTPUT.parent.parent, OUTPUT.parent, OUTPUT):
        try:
            info = checked_stat(path)
        except FileNotFoundError:
            break
        if not stat.S_ISDIR(info.st_mode):
            raise Problem("unsafe_output", "输出路径不是目录", 500)
        volume = path

    used = 0
    if volume == OUTPUT:
        for folder in OUTPUT.iterdir():
            if stat.S_ISDIR(checked_stat(folder).st_mode):
                for file in folder.iterdir():
                    info = checked_stat(file)
                    if stat.S_ISREG(info.st_mode):
                        used += info.st_size
    # Two originals and four encoded layers, allowing for PNG overhead.
    allowance = 2 * MAX_BYTES + 9 * MAX_PIXELS + 2_000_000
    return Quota(used, shutil.disk_usage(volume).free, allowance)


def reserve():
    reason = quota().blocked_by
    if reason:
        raise Problem("storage_limit", reason + "，请运行 scripts/doctor.sh 核对余量", 507)
    OUTPUT.mkdir(parents=True, exist_ok=True)


def inspect_pair(reference: BinaryIO, sample: BinaryIO, config: Config, seed: int | None) -> Result:
    reserve()
    start = perf_counter()
    original, ref = decode(reference)
    inspected, gray = decode(sample)
    if ref.shape != gray.shape:
        raise Problem("size_mismatch", "模板与待测图的像素尺寸须一致")
    ready = perf_counter()
    detection = ENGINE.inspect(ref, gray, config)
    end = perf_counter()
    uid = uuid4().hex
    height, width = gray.shape
    result = Result(id=uid, created_at=datetime.now(timezone.utc),
                    source_type="synthetic" if seed is not None else "unspecified",
                    declared_seed=seed, width=width, height=height,
                    sha256={"reference": sha256(original).hexdigest(), "sample": sha256(inspected).hexdigest()},
                    config=config, verdict=detection.verdict, reason=detection.reason,
                    defects=detection.defects, preprocess_ms=round(1000*(ready-start), 4),
                    algorithm_ms=round(1000*(end-ready), 4),
                    artifacts={k: f"{k}.png" for k in LAYERS})
    folder = OUTPUT / uid
    folder.mkdir(mode=0o700)
    try:
        (folder / "reference.png").write_bytes(original)
        (folder / "sample.png").write_bytes(inspected)

        def save(name, pixels):
            if not cv2.imwrite(str(folder / result.artifacts[name]), pixels):
                raise OSError("PNG write failed")

        save("diff", detection.diff)
        save("mask", detection.mask)
        save("heatmap", cv2.applyColorMap(detection.diff, cv2.COLORMAP_INFERNO))
        overlay = cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)
        for item in detection.defects:
            x, y, right, bottom = item.bbox
            # Dark keyline separates the one-pixel box from bright traces.
            cv2.rectangle(overlay, (x, y), (right-1, bottom-1), (0, 0, 0), 2)
            cv2.rectangle(overlay, (x, y), (right-1, bottom-1), (0, 220, 255), 1)
        save("overlay", overlay)
        (folder / "result.tmp").write_text(result.model_dump_json(indent=2) + "\n")
        (folder / "result.tmp").rename(folder / "result.json")
    except Exception:
        shutil.rmtree(folder, ignore_errors=True)
        raise
    return result
