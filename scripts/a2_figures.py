"""Diagnostic crops of actual predictions, post-evaluation only."""
import cv2
import numpy as np


def label(sheet, text, x, y, color=(210, 220, 218), scale=.5):
    cv2.putText(sheet, text, (x, y), cv2.FONT_HERSHEY_SIMPLEX, scale, color, 1, cv2.LINE_AA)


def failures(folder, samples):
    if not samples:
        return
    sheet = np.full((102+92*len(samples), 890, 3), (26, 32, 30), np.uint8)
    label(sheet, "A2   /   SYNTHETIC     +7, -5 px     /     B   translation + absdiff", 20, 32, scale=.62)
    for x, name in zip((20, 310, 452, 594, 736), ("Sample ID", "Aligned ref", "Sample", "Abs diff", "Mask")):
        label(sheet, name, x, 74)
    for i, (uid, kind, box, crops) in enumerate(samples):
        top = 90+92*i
        label(sheet, uid, 20, top+21)
        color = (95, 190, 250) if kind == "FP" else (224, 211, 109)
        label(sheet, kind + ("   prediction" if kind == "FP" else "   truth"), 20, top+46, color)
        label(sheet, str(box), 20, top+68, scale=.43)
        for j, crop in enumerate(crops):
            left = 310+142*j
            expanded = cv2.resize(crop, (128, 80), interpolation=cv2.INTER_NEAREST)
            sheet[top:top+80, left:left+128] = cv2.cvtColor(expanded, cv2.COLOR_GRAY2BGR)
    if not cv2.imwrite(str(folder/"failures.png"), sheet):
        raise OSError("figure write failed")


def crop_failure(samples, row, truth, sample, result, alignment):
    # Only count actual unmatched predictions / annotations. No overlays on the crops.
    for kind, indices, boxes in (("FP", row["fp_indices"], [d.bbox for d in result.defects]),
                                 ("FN", row["fn_indices"], truth)):
        if not indices or sum(k == kind for _, k, *_ in samples) >= 3:
            continue
        box = list(boxes[indices[0]])
        x, y = (box[0]+box[2])//2, (box[1]+box[3])//2
        crops = [im[y-20:y+20, x-32:x+32].copy()
                 for im in (alignment.reference, sample, result.diff, result.mask)]
        samples.append((row["id"], kind, box, crops))
