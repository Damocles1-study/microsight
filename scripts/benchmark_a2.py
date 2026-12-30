"""One offline split at a time, CPU only. Never replace an earlier run."""
import argparse
from datetime import datetime
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import platform
import resource
import shutil
import subprocess
from scripts.version import snapshot
from tempfile import mkdtemp
from time import perf_counter_ns

import cv2
import numpy as np
import PIL

from backend.app.vision import baseline, registration
from backend.app.vision.inspection import decode, ROOT
from scripts.a2_data import groups, SIZE
from scripts.a2_figures import crop_failure, failures
from scripts.a2_metrics import match, summarize, timings

PLAN = ROOT / "experiments/configs/A2.json"
OUTPUT = ROOT / "data/outputs/a2"


def digest(value):
    return sha256(json.dumps(value, sort_keys=True, allow_nan=False).encode()).hexdigest()


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2, allow_nan=False) + "\n")


def reserve(split):
    if any(p.is_symlink() for p in (OUTPUT, OUTPUT.parent, OUTPUT.parent.parent)):
        raise ValueError("输出目录不允许软链接")
    used = int(subprocess.check_output(["du", "-sk", ROOT]).split()[0]) * 1024
    allowance = 50_000_000
    if used + allowance > 3_000_000_000 or shutil.disk_usage(ROOT).free < 25_000_000_000 + allowance:
        raise OSError("项目或剩余空间达到预算限制")
    OUTPUT.mkdir(parents=True, exist_ok=True)
    return Path(mkdtemp(dir=OUTPUT, prefix=split+"-"))


def environment():
    commit, dirty = snapshot()
    files = [PLAN, *sorted((ROOT/"scripts").glob("*a2*.py")),
             *[ROOT/"backend/app/vision"/f"{k}.py" for k in ("baseline", "registration", "inspection")]]
    return dict(time=datetime.now().astimezone().isoformat(), git=commit or None,
                dirty=dirty,
                code_sha256={str(p.relative_to(ROOT)): sha256(p.read_bytes()).hexdigest() for p in files},
                arch=platform.machine(), macos=platform.mac_ver()[0], load_avg=os.getloadavg(),
                python=platform.python_version(), numpy=np.__version__, pillow=PIL.__version__,
                opencv=cv2.__version__, threads=cv2.getNumThreads(), device="cpu")


def predict(ref, sample, config, limits):
    start = perf_counter_ns()
    if limits is None:
        alignment = None
        result = baseline.AbsDiff().inspect(ref, sample, config)
    else:
        alignment = registration.register(ref, sample, config, limits)
        result = alignment.detection
    elapsed = (perf_counter_ns()-start)/1e6
    record = dict(algorithm_ms=elapsed, verdict=result.verdict if result else "REVIEW",
                  reason=result.reason if result else alignment.quality["reason"],
                  predictions=[d.model_dump(mode="json") for d in result.defects] if result else [])
    if alignment:
        record["registration"] = alignment.quality
    return record, result, alignment


def save_example(folder, images, sample, result, alignment):
    folder.mkdir()
    for name, data in zip(("reference", "sample"), images):
        (folder / f"{name}.png").write_bytes(data)
    layers = dict(diff=result.diff, mask=result.mask,
                  heatmap=cv2.applyColorMap(result.diff, cv2.COLORMAP_INFERNO))
    if alignment:
        layers.update(registered_reference=alignment.reference, valid=alignment.valid)
    overlay = cv2.cvtColor(sample, cv2.COLOR_GRAY2BGR)
    for d in result.defects:
        x, y, r, b = d.bbox
        cv2.rectangle(overlay, (x, y), (r-1, b-1), (0, 220, 255), 1)
    layers["overlay"] = overlay
    for name, pixels in layers.items():
        if not cv2.imwrite(str(folder/f"{name}.png"), pixels):
            raise OSError("layer write failed")


def run(plan, split, folder):
    env = environment()
    limits = registration.Limits(**plan["registration"])
    variants = {"default": {}}
    if split == "dev":
        variants.update(plan["dev_only"])
    configs = {k: baseline.Config(**(plan["baseline"] | v)) for k, v in variants.items()}
    methods = {f"{method}-{key}": (config, setting) for key, config in configs.items()
               for method, setting in (("A", None), ("B", limits))}
    examples = []
    manifest, rows, preprocessing = [], [], []
    for images, item in groups(plan, split):
        start = perf_counter_ns()
        ref, sample = [decode(BytesIO(im))[1] for im in images]
        preprocessing.append((perf_counter_ns()-start)/1e6)
        ref.flags.writeable = sample.flags.writeable = False
        before = [sha256(im).digest() for im in (ref, sample)]
        manifest.append(item)
        for name, (config, setting) in methods.items():
            record, result, alignment = predict(ref, sample, config, setting)
            boxes = [d["bbox"] for d in record["predictions"]]
            scores = match(boxes, item["truth"], plan["iou"])
            row = dict(id=item["id"], method=name, condition=item["condition"], **record, **scores)
            rows.append(row)
            if name == "B-default" and result and item["condition"] == "shift":
                crop_failure(examples, row, item["truth"], sample, result, alignment)
            if (item["seed"] == plan["groups"][split][0] and item["condition"] == "shift"
                    and item["case"] == "pair" and name.endswith("-default") and result):
                save_example(folder/name, images, sample, result, alignment)
        if before != [sha256(im).digest() for im in (ref, sample)]:
            raise RuntimeError("input mutated")

    failures(folder, examples)
    summary = {}
    for name in methods:
        subset = [row for row in rows if row["method"] == name]
        by_condition = {k: summarize([r for r in subset if r["condition"] == k])
                        for k in plan["conditions"]}
        summary[name] = dict(total=summarize(subset), conditions=by_condition,
                             algorithm_ms=timings([r["algorithm_ms"] for r in subset]))
    write_json(folder/"manifest.json", manifest)
    with (folder/"rows.jsonl").open("w") as stream:
        for row in rows:
            stream.write(json.dumps(row, allow_nan=False, separators=(",", ":")) + "\n")
    env["peak_rss_bytes_macos"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    stable = [{k: v for k, v in r.items() if k != "algorithm_ms"} for r in rows]
    report = dict(source="synthetic", split=split, plan=plan, size=[SIZE, SIZE],
                  engines=[baseline.VERSION, registration.VERSION], environment=env,
                  manifest_hash=digest(manifest), predictions_hash=digest(stable),
                  protocol="sample xyxy half-open, greedy descending IoU >= threshold, class-agnostic",
                  preprocess_ms=timings(preprocessing), methods=summary)
    write_json(folder/"report.json", report)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--split", choices=["dev", "test"], default="dev")
    args = parser.parse_args()
    folder = reserve(args.split)
    print(folder.relative_to(ROOT), flush=True)
    report = run(json.loads(PLAN.read_text()), args.split, folder)
    for name, stats in report["methods"].items():
        print(name, stats["total"], stats["algorithm_ms"])
