"""Offline A2 fixtures. Only the generator and evaluator have access to truth."""
from hashlib import sha256

import cv2
import numpy as np

SIZE = 640
VERSION = "synthetic-traces-1"


def board(seed):
    rng = np.random.default_rng(seed)
    reference = np.full((SIZE, SIZE), 46, np.uint8)
    rows = []
    for i in range(8):
        y = 44 + i * 76 + int(rng.integers(-9, 10))
        x = int(rng.integers(170, 335))
        bend = int(rng.choice([-1, 1])) * int(rng.integers(15, 30))
        end = int(rng.integers(480, 600))
        line = [(45, y), (x, y), (x+32, y+bend), (end, y+bend)]
        cv2.polylines(reference, [np.int32(line)], False, 180, 10)
        for point in [line[0], line[-1], (x+70, y+bend)]:
            cv2.circle(reference, point, int(rng.integers(10, 18)), 180, -1)
            cv2.circle(reference, point, 5, 27, -1)
        rows.append(y)
    reference += rng.integers(0, 5, reference.shape, dtype=np.uint8)
    x = int(rng.integers(76, 140))
    y = rows[2]
    gap = [x, y-5, x+14, y+6]
    extra = [100, rows[5]+10, 112, rows[5]+27]
    return reference, gap, extra


def project(box, affine):
    # Pixel centres are integers. Transform outer edges then enclose in integer xyxy.
    x0, y0, x1, y1 = box
    corners = np.float64([[x0, y0], [x0, y1], [x1, y0], [x1, y1]]) - .5
    points = corners @ affine[:, :2].T + affine[:, 2] + .5
    return np.r_[np.floor(points.min(0)), np.ceil(points.max(0))].astype(int).tolist()


def encode(image):
    success, data = cv2.imencode(".png", image)
    if not success:
        raise OSError("PNG encode")
    return data.tobytes()


def fixture(seed, case, condition):
    reference, gap, extra = board(seed)
    sample = reference.copy()
    truth = {"clean": [], "pair": [gap, extra], "faint": [gap], "glare": []}[case]
    x0, y0, x1, y1 = gap
    if case in ("pair", "faint"):
        sample[y0:y1, x0:x1] -= 134 if case == "pair" else 18
    x0, y0, x1, y1 = extra
    if case in ("pair", "glare"):
        sample[y0:y1, x0:x1] += 134 if case == "pair" else 70

    matrix = cv2.getRotationMatrix2D(((SIZE-1)/2, (SIZE-1)/2), condition.get("degrees", 0), 1)
    matrix[:, 2] += [condition.get("dx", 0), condition.get("dy", 0)]
    sample = cv2.warpAffine(sample, matrix, (SIZE, SIZE), flags=cv2.INTER_NEAREST, borderValue=46)
    if "offset" in condition:
        sample = cv2.add(sample, condition["offset"])
    if "sigma" in condition:
        noise = np.random.default_rng([seed, 72]).normal(0, condition["sigma"], sample.shape)
        sample = np.clip(np.rint(sample + noise), 0, 255).astype(np.uint8)
    images = encode(reference), encode(sample)
    labels = dict(seed=seed, case=case, truth=[project(box, matrix) for box in truth],
                  true_reference_to_sample=matrix.tolist(),
                  sha256=[sha256(im).hexdigest() for im in images])
    return images, labels


def groups(plan, split):
    seeds = plan["groups"]["dev"] + plan["groups"]["test"]
    if len(seeds) != len(set(seeds)) or plan["generator"] != VERSION:
        raise ValueError("重复板组或发生器版本不一致")
    for seed in plan["groups"][split]:
        for condition, params in plan["conditions"].items():
            for case in plan["cases"]:
                images, labels = fixture(seed, case, params)
                yield images, dict(id=f"{seed}-{condition}-{case}", condition=condition, **labels)
