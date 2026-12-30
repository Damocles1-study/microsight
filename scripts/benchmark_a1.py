"""One fixed pair, repeated in memory. No HTTP, import or output encoding time."""
from datetime import datetime
from hashlib import sha256
from io import BytesIO
import json
from math import ceil
import os
import platform
import resource
from scripts.version import snapshot
from time import perf_counter_ns

import cv2
import numpy as np
import PIL

from backend.app.vision.baseline import Config, VERSION
from backend.app.vision.inspection import ENGINE, decode
from backend.app.vision.pcb import SAMPLES, SEED, VERSION as DATA_VERSION


def measure(inputs, config):
    start = perf_counter_ns()
    ref, sample = [decode(BytesIO(image))[1] for image in inputs]
    ready = perf_counter_ns()
    result = ENGINE.inspect(ref, sample, config)
    end = perf_counter_ns()
    assert result.verdict == "NG" and len(result.defects) == 2
    return [(ready-start)/1e6, (end-ready)/1e6]


def main():
    folder = SAMPLES / str(SEED)
    images = [(folder / f"{k}.png").read_bytes() for k in ("reference", "defect")]
    config = Config()
    commit, dirty = snapshot()
    info = dict(experiment="A1-local-01", time=datetime.now().astimezone().isoformat(),
                git=commit or None, dirty=dirty, python=platform.python_version(),
                arch=platform.machine(), macos=platform.mac_ver()[0], load_avg=os.getloadavg(),
                opencv=cv2.__version__, threads=cv2.getNumThreads(), numpy=np.__version__,
                pillow=PIL.__version__, source="synthetic", generator=DATA_VERSION,
                seed=SEED, size=[640, 640], sha256=[sha256(x).hexdigest() for x in images],
                engine=VERSION, config=config.model_dump())
    cold = measure(images, config)
    warm = [measure(images, config) for _ in range(30)]
    for i, name in enumerate(("preprocess_ms", "algorithm_ms")):
        values = sorted(row[i] for row in warm)
        info[name] = dict(first=cold[i], warm_n=len(values),
                          p50=values[ceil(.50*len(values))-1], p95=values[ceil(.95*len(values))-1])
    info["peak_rss_bytes_macos"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    print(json.dumps(info, indent=2))


if __name__ == "__main__":
    main()
