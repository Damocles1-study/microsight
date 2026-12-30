"""Class-agnostic, deterministic one-to-one localization metrics."""
from collections import Counter
from math import ceil
from statistics import mean


def iou(a, b):
    def area(box):
        x, y, r, s = box
        return max(0, r-x) * max(0, s-y)

    intersection = area([max(a[0], b[0]), max(a[1], b[1]),
                         min(a[2], b[2]), min(a[3], b[3])])
    return intersection / (area(a) + area(b) - intersection)


def match(predicted, truth, threshold):
    if not 0 < threshold <= 1:
        raise ValueError("invalid IoU")
    pairs = sorted((-iou(a, b), i, j) for i, a in enumerate(predicted) for j, b in enumerate(truth))
    fp, fn = set(range(len(predicted))), set(range(len(truth)))
    hits = []
    for negative, i, j in pairs:
        if -negative < threshold:
            break
        if i in fp and j in fn:
            fp.remove(i)
            fn.remove(j)
            hits.append([i, j, -negative])
    return dict(matches=hits, fp_indices=sorted(fp), fn_indices=sorted(fn))


def summarize(rows):
    scores = [m[2] for row in rows for m in row["matches"]]
    tp = len(scores)
    fp = sum(len(row["fp_indices"]) for row in rows)
    fn = sum(len(row["fn_indices"]) for row in rows)

    def ratio(n, d):
        return round(n/d, 6) if d else None

    return dict(n=len(rows), verdicts=dict(Counter(row["verdict"] for row in rows)),
                tp=tp, fp=fp, fn=fn, precision=ratio(tp, tp+fp), recall=ratio(tp, tp+fn),
                f1=ratio(2*tp, 2*tp+fp+fn), matched_iou=mean(scores) if scores else None)


def timings(values):
    warm = sorted(values[1:])
    return dict(first=values[0], warm_n=len(warm),
                p50=warm[ceil(.5*len(warm))-1], p95=warm[ceil(.95*len(warm))-1])
