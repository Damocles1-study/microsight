"""Procedural aligned PCB fixtures. Only this generator and tests know the labels."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

SEED = 2401
VERSION = "pcb-pair-2"
SAMPLES = Path(__file__).resolve().parents[3] / "data/samples/a1" / VERSION


def png(image: Image.Image) -> bytes:
    stream = BytesIO()
    image.save(stream, format="PNG")
    return stream.getvalue()


def generate(seed: int = SEED):
    rng = np.random.default_rng(seed)
    board = Image.new("RGB", (640, 640), "#123e37")
    pen = ImageDraw.Draw(board)
    copper = "#e5a469"
    for row in range(8):
        y = 48 + row * 78
        for x in (52, 588):
            pen.ellipse((x-23, y-23, x+23, y+23), copper)
        pen.line([(52, y), (255, y), (281, y+26), (359, y+26),
                  (385, y), (588, y)], copper, width=13, joint="curve")
        for x in (52, 588):
            pen.ellipse((x-9, y-9, x+9, y+9), "#0b201e")
        for x in (145, 495):
            pen.line([(x, y), (x+30, y+30), (x+74, y+30)], copper, 6)
            pen.ellipse((x+65, y+21, x+83, y+39), copper)
            pen.ellipse((x+71, y+27, x+77, y+33), "#0b201e")

    # Shared substrate grain. No resampling or displacement between exposures.
    grain = rng.integers(-5, 6, (640, 640, 1), dtype=np.int16)
    reference = (np.asarray(board) + grain).astype(np.uint8)
    defect = reference.copy()
    x = int(rng.integers(90, 126))
    defect[198:211, x:x+16] = (18, 62, 55)
    defect[445:466, 422:434] = (229, 164, 105)
    faint = reference.copy()
    faint[198:211, x:x+16] -= 18
    glare = reference.copy()
    glare[445:466, 422:434] += 70
    images = {name: png(Image.fromarray(array)) for name, array in
              [("reference", reference), ("defect", defect), ("faint", faint), ("glare", glare)]}
    images["clean"] = images["reference"]
    gap = [x, 198, x+16, 211]
    truth = {"defect": [gap, [422, 445, 434, 466]], "clean": [], "faint": [gap], "glare": []}
    manifest = dict(source_type="synthetic", generator=VERSION, seed=seed, size=[640, 640],
                    grain_range=[-5, 5], faint_delta=-18, glare_delta=70,
                    sha256={k: sha256(v).hexdigest() for k, v in images.items()},
                    truth_xyxy_half_open=truth)
    return images, manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--seed", type=int, default=SEED)
    args = parser.parse_args()
    images, manifest = generate(args.seed)
    folder = SAMPLES / str(args.seed)
    folder.mkdir(parents=True, exist_ok=True)
    files = {k + ".png": v for k, v in images.items()}
    files["truth.json"] = (json.dumps(manifest, indent=2) + "\n").encode()
    for name, data in files.items():
        path = folder / name
        if path.is_symlink() or (path.exists() and path.read_bytes() != data):
            parser.error(f"{name} 已存在且不一致，拒绝覆盖")
        if not path.exists():
            with path.open("xb") as f:
                f.write(data)
    print(folder.relative_to(SAMPLES.parents[3]))
