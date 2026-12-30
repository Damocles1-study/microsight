"""Baseline A. Aligned 8-bit grayscale pixels in, localization only."""
from dataclasses import dataclass
from typing import Literal, Protocol

import cv2
import numpy as np
from pydantic import BaseModel, Field

# On the macOS GCD build, zero disables OpenCV parallel regions.
cv2.setNumThreads(0)
VERSION = "absdiff-1.0"
MIN_STD = 4.0
MAX_CHANGED = 0.25


class Config(BaseModel):
    threshold: int = Field(default=35, ge=1, le=254)
    kernel: Literal[1, 3, 5, 7] = 3
    min_area: int = Field(default=12, ge=1, le=100000)


class Defect(BaseModel):
    bbox: tuple[int, int, int, int]
    area_px: int
    direction: Literal["brighter", "darker", "mixed"]
    score: float
    score_type: str = "mean_absdiff_gray_0_255"
    label: str = "suspected defect"


@dataclass
class Detection:
    verdict: Literal["OK", "NG", "REVIEW"]
    reason: str | None
    defects: list[Defect]
    diff: np.ndarray
    mask: np.ndarray


class VisionEngine(Protocol):
    def inspect(self, reference: np.ndarray, sample: np.ndarray, config: Config) -> Detection: ...


class AbsDiff:
    def inspect(self, reference: np.ndarray, sample: np.ndarray, config: Config) -> Detection:
        diff = cv2.absdiff(reference, sample)
        _, mask = cv2.threshold(diff, config.threshold, 255, cv2.THRESH_BINARY)

        def review(reason):
            return Detection("REVIEW", reason, [], diff, mask)

        if any(cv2.meanStdDev(im)[1].item() < MIN_STD for im in (reference, sample)):
            return review("low_texture")
        changed = cv2.countNonZero(mask)
        if changed > mask.size * MAX_CHANGED:
            return review("excessive_change")
        kernel = np.ones((config.kernel, config.kernel), np.uint8)
        mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel)
        mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)
        # Every foreground component contains at least one horizontal run.
        # Bound the stats table before allocating it for fragmented inputs.
        runs = cv2.countNonZero(mask[:, :1]) + np.count_nonzero(mask[:, 1:] > mask[:, :-1])
        if runs > 100000:
            return review("fragmented_mask")
        count, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
        keep = stats[:, cv2.CC_STAT_AREA] >= config.min_area
        keep[0] = False
        if keep.sum() > 500:
            return review("too_many_components")
        defects = []
        for index in range(1, count):
            if not keep[index]:
                continue
            x, y, w, h, area = map(int, stats[index])
            roi = np.s_[y:y+h, x:x+w]
            component = (labels[roi] == index).astype(np.uint8)
            delta = cv2.mean(sample[roi], component)[0] - cv2.mean(reference[roi], component)[0]
            strength = cv2.mean(diff[roi], component)[0]
            direction = "mixed" if abs(delta) < strength / 2 else ("brighter" if delta > 0 else "darker")
            defects.append(Defect(bbox=(x, y, x+w, y+h), area_px=area,
                                  direction=direction, score=round(strength, 3)))
        mask = (keep.astype(np.uint8) * 255)[labels]
        if changed and not defects:
            return review("all_changes_filtered")
        return Detection("NG" if defects else "OK", None, defects, diff, mask)
