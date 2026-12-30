"""Print an A4 report without writing samples, changing prior runs or starting HTTP."""
from datetime import datetime
from hashlib import sha256
import json
import os
from pathlib import Path
import platform
import resource
from scripts.version import snapshot
from time import perf_counter_ns

import cv2
import numpy as np

from backend.app.measurement import engine, experiment
from scripts.a2_metrics import timings


def benchmark():
    sample, _ = experiment.generate("noise", 4100)
    png = np.frombuffer(experiment.png(sample), np.uint8)
    decode, algorithm = [], []
    for _ in range(31):
        start = perf_counter_ns()
        gray = cv2.imdecode(png, cv2.IMREAD_GRAYSCALE)
        middle = perf_counter_ns()
        experiment.ENGINE.measure(gray, None)
        end = perf_counter_ns()
        decode.append((middle-start)/1e6)
        algorithm.append((end-middle)/1e6)
    return dict(group="noise", seed=4100, size=[480,320], decode_ms=timings(decode),
                measure_ms=timings(algorithm))


def main():
    root = Path(__file__).resolve().parents[1]
    commit, dirty = snapshot()
    files = [Path(m.__file__).resolve() for m in (engine, experiment)] + [Path(__file__).resolve()]
    report = dict(id="A4-local-01", date=datetime.now().astimezone().isoformat(), git=commit or None,
                  dirty=dirty,
                  code_sha256={str(f.relative_to(root)): sha256(f.read_bytes()).hexdigest() for f in files},
                  macos=platform.mac_ver()[0], arch=platform.machine(), load_avg=os.getloadavg(),
                  python=platform.python_version(), numpy=np.__version__, opencv=cv2.__version__,
                  device="CPU", threads=cv2.getNumThreads(), timing=benchmark(), results=[])
    for group, threshold in [("clean", None), ("noise", None), ("stress", None),
                             ("clean", 96), ("clean", 150)]:
        data = experiment.run(group, threshold)
        entry = data.model_dump(mode="json", exclude={"frames": {"__all__": {"holes": {"__all__": {"contour"}}}}})
        entry["full_sha256"] = sha256(data.model_dump_json().encode()).hexdigest()
        report["results"].append(entry)
    if platform.system() == "Darwin":
        report["peak_rss_bytes"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    print(json.dumps(report, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
