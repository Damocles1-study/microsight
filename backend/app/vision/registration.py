"""CPU integer translation. Keep all predictions on the original sample grid."""
from dataclasses import dataclass

import cv2
import numpy as np

from .baseline import AbsDiff, Config, Detection, MIN_STD

VERSION = "phase-translation-1"


@dataclass(frozen=True)
class Limits:
    min_response: float
    max_shift: int
    residual_threshold: int
    max_fraction: float


@dataclass
class Alignment:
    quality: dict
    reference: np.ndarray | None
    valid: np.ndarray | None
    detection: Detection | None


def translation(dx, dy):
    return [[1, 0, dx], [0, 1, dy], [0, 0, 1]]


def register(reference: np.ndarray, sample: np.ndarray, config: Config, limits: Limits) -> Alignment:
    quality = {"status": "needs_review"}

    def reject(reason):
        quality["reason"] = reason
        return Alignment(quality, None, None, None)

    if reference.shape != sample.shape or reference.ndim != 2:
        return reject("size_mismatch")
    height, width = sample.shape
    if min(height, width) < 2 * limits.max_shift + 1:
        return reject("small_image")
    if any(cv2.meanStdDev(im)[1].item() < MIN_STD for im in (reference, sample)):
        return reject("low_texture")

    # phaseCorrelate can window in place, so both arguments are private copies.
    window = cv2.createHanningWindow((width, height), cv2.CV_32F)
    (x, y), response = cv2.phaseCorrelate(reference.astype(np.float32),
                                          sample.astype(np.float32), window)
    if not np.isfinite([x, y, response]).all():
        return reject("invalid_peak")
    quality.update(shift_xy=[round(x, 5), round(y, 5)], response=round(response, 6))
    if response < limits.min_response:
        return reject("weak_peak")
    dx, dy = round(x), round(y)
    if max(abs(dx), abs(dy)) > limits.max_shift:
        return reject("large_shift")

    forward = translation(dx, dy)
    aligned = cv2.warpAffine(reference, np.float64(forward[:2]), (width, height),
                             flags=cv2.INTER_NEAREST, borderMode=cv2.BORDER_CONSTANT)
    left, top = max(dx, 0), max(dy, 0)
    right, bottom = width + min(dx, 0), height + min(dy, 0)
    region = np.s_[top:bottom, left:right]
    residual = cv2.absdiff(aligned[region], sample[region])
    fraction = float(np.mean(residual > limits.residual_threshold))
    quality["residual_fraction"] = round(fraction, 7)
    if fraction > limits.max_fraction:
        return reject("high_residual")

    # Crop before thresholding AND morphology. Restore sample coordinates afterwards.
    result = AbsDiff().inspect(aligned[region], sample[region], config)
    for defect in result.defects:
        x0, y0, x1, y1 = defect.bbox
        defect.bbox = (x0+left, y0+top, x1+left, y1+top)
    valid = np.zeros_like(sample)
    valid[region] = 255
    for name in ("mask", "diff"):
        full = np.zeros_like(sample)
        full[region] = getattr(result, name)
        setattr(result, name, full)
    quality.update(status="registered", reference_to_sample=forward,
                   sample_to_reference=translation(-dx, -dy),
                   valid_xyxy=[left, top, right, bottom])
    return Alignment(quality, aligned, valid, result)
