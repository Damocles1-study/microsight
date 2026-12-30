"""Fit dark components in a regular 3 × 2 fixture. No sample labels here."""
from math import pi, sqrt
from typing import Protocol

import cv2
import numpy as np
from pydantic import BaseModel

CELL = 160
MIN_AREA = 100
MAX_ELLIPSE_RMS = 1.5
VERSION = "grid-contour-1"
cv2.setNumThreads(0)


class Fit(BaseModel):
    area: float
    perimeter: float
    diameter: float
    circularity: float
    centroid: tuple[float, float]
    circle: tuple[float, float, float]  # cx, cy, radius
    ellipse: tuple[float, float, float, float, float]  # cx, cy, width, height, degrees
    circle_rms: float
    ellipse_rms: float


class Hole(BaseModel):
    contour: list[tuple[int, int]]
    reason: str | None = None
    fit: Fit | None = None


class MeasurementEngine(Protocol):
    def measure(self, pixels: np.ndarray, threshold: int | None) -> tuple[int, list[Hole]]: ...


def rms(values):
    return float(np.sqrt(np.mean(values**2)))


def fit_contour(contour, origin):
    x0, y0 = origin
    points = contour.reshape(-1, 2)
    outline = points.tolist()
    if np.any((points <= origin) | (points >= (x0 + CELL - 1, y0 + CELL - 1))):
        return Hole(contour=outline, reason="boundary")
    area = cv2.contourArea(contour)
    perimeter = cv2.arcLength(contour, True)
    if perimeter <= 0 or area < MIN_AREA or len(points) < 5:
        return Hole(contour=outline, reason="too_small")

    # Algebraic least squares for x² + y² = 2cx*x + 2cy*y + c.
    x, y = points.astype(float).T
    design = np.column_stack((2*x, 2*y, np.ones(len(x))))
    (cx, cy, c), _, rank, _ = np.linalg.lstsq(design, x*x+y*y, rcond=None)
    radius2 = c + cx*cx + cy*cy
    if rank < 3 or radius2 <= 0:
        return Hole(contour=outline, reason="degenerate")
    radius = sqrt(radius2)
    (ex, ey), (width, height), angle = cv2.fitEllipse(contour)
    if not np.isfinite([ex, ey, width, height, angle]).all() or min(width, height) <= 0:
        return Hole(contour=outline, reason="degenerate")
    # Radius of the ellipse along each observed ray, not shortest distance.
    theta = np.arctan2(y-ey, x-ex) - np.deg2rad(angle)
    expected = 0.5 / np.hypot(np.cos(theta)/width, np.sin(theta)/height)
    moments = cv2.moments(contour)
    fit = Fit(area=area, perimeter=perimeter, diameter=2*sqrt(area/pi),
              circularity=4*pi*area/perimeter**2,
              centroid=(moments["m10"]/area, moments["m01"]/area),
              circle=(cx, cy, radius), ellipse=(ex, ey, width, height, angle),
              circle_rms=rms(np.hypot(x-cx, y-cy)-radius),
              ellipse_rms=rms(np.hypot(x-ex, y-ey)-expected))
    reason = "poor_fit" if fit.ellipse_rms > MAX_ELLIPSE_RMS else None
    return Hole(contour=outline, fit=fit, reason=reason)


def component(mask, origin):
    x, y = origin
    contours, _ = cv2.findContours(mask[y:y+CELL, x:x+CELL], cv2.RETR_LIST,
                                   cv2.CHAIN_APPROX_NONE, offset=origin)
    if not contours:
        return Hole(contour=[], reason="empty")
    if len(contours) != 1:
        return Hole(contour=[], reason="ambiguous")
    return fit_contour(contours[0], origin)


class GridEngine:
    def measure(self, pixels, threshold=None):
        if pixels.shape != (2*CELL, 3*CELL) or pixels.dtype != np.uint8:
            raise ValueError("需要 480 × 320 灰度图")
        mode = cv2.THRESH_BINARY_INV
        if threshold is None:
            mode |= cv2.THRESH_OTSU
        used, mask = cv2.threshold(cv2.medianBlur(pixels, 3), threshold or 0, 255, mode)
        return int(used), [component(mask, (x*CELL, y*CELL)) for y in range(2) for x in range(3)]
