"""Deterministic fixtures and evaluation. Ground truth joins only after fitting."""
from hashlib import sha256
from math import sqrt
from statistics import fmean
from typing import Literal

import cv2
import numpy as np
from pydantic import BaseModel

from .engine import CELL, MAX_ELLIPSE_RMS, MIN_AREA, VERSION, GridEngine, Hole, MeasurementEngine

Group = Literal["clean", "noise", "stress"]
SEED = 4100
ENGINE: MeasurementEngine = GridEngine()


class Truth(BaseModel):
    shape: str
    center: tuple[int, int]
    radii: tuple[int, int] | None
    diameter: float | None


class Frame(BaseModel):
    seed: int
    sha256: str
    threshold: int
    holes: list[Hole]
    errors: list[float | None]


class Stats(BaseModel):
    count: int
    total: int
    mae: float | None
    rmse: float | None
    bias: float | None
    pooled_sd: float | None
    repeat_df: int


class Experiment(BaseModel):
    source: Literal["synthetic"] = "synthetic"
    dataset: str = "holes-1"
    engine: str = VERSION
    unit: Literal["px"] = "px"
    group: Group
    manual_threshold: int | None
    min_area: int = MIN_AREA
    max_ellipse_rms: float = MAX_ELLIPSE_RMS
    truth: list[Truth]
    frames: list[Frame]
    stats: Stats


def generate(group: Group, seed: int):
    truth = []
    tiles = []
    y, x = np.mgrid[:CELL, :CELL]
    for i, radius in enumerate((25, 35, 45, 54, 60, 50)):
        shape = ("notch", "burr", "occlusion", "clipped", "tiny", "empty")[i] if group == "stress" else (
            "circle" if i < 5 else "ellipse")
        cx, cy = (18 if shape == "clipped" else 80), 80
        a, b = (2, 2) if shape == "tiny" else (radius, 31 if shape == "ellipse" else radius)
        region = ((x-cx)/a)**2 + ((y-cy)/b)**2 <= 1
        if shape == "notch":
            region &= ~((x >= cx+9) & (abs(y-cy) <= 7))
        elif shape == "burr":
            region |= (x >= cx) & (x <= cx+a+18) & (abs(y-cy) <= 4)
        elif shape == "occlusion":
            region &= y < cy+4
        elif shape == "empty":
            region[:] = False
        tiles.append(np.where(region, 38, 218).astype(np.uint8))
        truth.append(Truth(shape=shape, center=(cx+i%3*CELL, cy+i//3*CELL), radii=None if shape == "empty" else (a,b),
                           diameter=2*sqrt(a*b) if group != "stress" else None))
    image = cv2.GaussianBlur(np.block([tiles[:3], tiles[3:]]), (5, 5), 1)
    if group == "noise":
        rng = np.random.default_rng(seed)
        # Bounded sensor noise and a stronger perturbation on the blurred rim.
        rim = (image > 38) & (image < 218)
        noise = rng.uniform(-1, 1, image.shape) * np.where(rim, 48, 10)
        image = np.clip(image + noise + np.linspace(-24, 24, image.shape[1]), 0, 255).astype(np.uint8)
    return image, truth


def png(image):
    return cv2.imencode(".png", image)[1].tobytes()


def statistics(frames):
    values = [v for f in frames for v in f.errors if v is not None]
    # Pool within-hole variation only. Differences between diameters are not repeats.
    ss, df = 0., 0
    for column in zip(*(f.errors for f in frames), strict=True):
        repeated = [v for v in column if v is not None]
        if len(repeated) > 1:
            mean = fmean(repeated)
            ss += sum((v-mean)**2 for v in repeated)
            df += len(repeated)-1
    return Stats(count=len(values), total=sum(len(f.errors) for f in frames),
                 mae=fmean(map(abs, values)) if values else None,
                 rmse=sqrt(fmean(v*v for v in values)) if values else None,
                 bias=fmean(values) if values else None,
                 pooled_sd=sqrt(ss/df) if df else None, repeat_df=df)


def run(group: Group, threshold: int | None = None):
    frames = []
    for seed in range(SEED, SEED+(5 if group == "noise" else 1)):
        image, truth = generate(group, seed)
        used, holes = ENGINE.measure(image, threshold)
        errors = [h.fit.diameter-t.diameter if h.fit and not h.reason and t.diameter is not None else None
                  for h, t in zip(holes, truth, strict=True)]
        frames.append(Frame(seed=seed, sha256=sha256(png(image)).hexdigest(),
                            threshold=used, holes=holes, errors=errors))
    return Experiment(group=group, manual_threshold=threshold, truth=truth,
                      frames=frames, stats=statistics(frames))
