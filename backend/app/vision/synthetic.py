"""A0 display specimen. Procedural artwork, no labels or predictions."""
import hashlib
import json
import random
from math import atan2, cos, hypot, sin
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

SAMPLES = Path(__file__).resolve().parents[3] / "data" / "samples" / "a0"
SIZE = (960, 720)
SEED = 2401


def via(radius: int, rng: random.Random) -> Image.Image:
    """Shaded annular copper pad and recessed bore."""
    r = radius
    tile = Image.new("RGBA", (2*r+1, 2*r+1))
    pixel = tile.load()
    for y in range(-r, r+1):
        for x in range(-r, r+1):
            d = hypot(x, y) / r
            if d > 1:
                continue
            angle = atan2(y, x)
            light = cos(angle+2.1)
            if d < .42:
                base = (6, 17, 17)
                value = 0.8 + d
            elif d < .54:
                base = (140, 76, 42)
                value = .66 - .48 * light + .14 * sin(d*200)
            elif d < .56 or .92 < d < .935:
                base = (133, 69, 30)
                value = 1 + .2 * light
            elif d > .975:
                base = (80, 50, 28)
                value = 1 + .7 * light
            else:
                base = (230, 154, 87)
                value = 1 + .17*light + .13*cos(3*angle+.4) + .04*sin(d*330)
                if d < .58 or d > .95:
                    value += .27
            value += rng.gauss(0, .07)
            pixel[x+r, y+r] = tuple(round(c*value) for c in base) + (255,)
    return tile


def render(seed: int) -> Image.Image:
    rng = random.Random(seed)
    board = Image.new("RGB", (1500, 1500), "#103b35")
    pen = ImageDraw.Draw(board)

    def trace(points, width):
        for delta, color in [(6, "#072b26"), (3, "#397061"), (0, "#1b5045")]:
            pen.line(points, color, width+delta, joint="curve")

    for n in range(-3, 4):
        x = 750 + 212*n
        for j in range(-2, 3):
            y = 750 + j*230
            trace([(x-212,y), (x,y)], 44)
            for k in range(3):
                yy = y + 80 + k*26
                trace([(x-212,yy), (x-151,yy), (x-111,yy+40),
                       (x-84,yy+40), (x-44,yy), (x,yy)], 12)
            if (j+n) % 3 == 0:
                trace([(x-106,y+143), (x-106,y+230)], 22)
    # Fine board silkscreen. All marks are part of the illustration.
    silk = "#bfd0b3"
    for x, y, name in [(433, 520, "J04"), (856, 750, "TP"), (432, 980, "J06")]:
        pen.line([(x-33,y+38),(x+33,y+38),(x+33,y-38),(x-33,y-38)], silk, 3)
        pen.text((x,y), name, font=ImageFont.load_default(26), anchor="mm", fill=silk)
    for x in (644, 1068):
        for y in (520, 980):
            pen.line([(x-20,y),(x+20,y)], silk, 4)
            pen.line([(x,y-20),(x,y+20)], silk, 4)
    for n in range(-3,4):
        for j in range(-2,3):
            x, y = 750+212*n, 750+230*j
            for dx, dy, r in [(0,0,68 if not (n or j) else 57), (-106, 143, 18)]:
                pad = via(r, rng)
                board.paste(pad, (x+dx-r,y+dy-r), pad)

    image = board.rotate(27, Image.Resampling.BICUBIC).crop((270,390,1230,1110))
    light = Image.linear_gradient("L").rotate(-24, expand=True).crop((96,96,244,244))
    image = ImageChops.multiply(image, light.resize(SIZE).point(lambda v: 255-v*.44).convert("RGB"))
    noise = Image.frombytes("L", SIZE, rng.randbytes(SIZE[0]*SIZE[1]))
    grain = noise.point(lambda v: 128+(v-128)*.115)
    return ImageChops.add(image, grain.convert("RGB"), offset=-128).filter(ImageFilter.GaussianBlur(.42))


def generate(folder: Path = SAMPLES, seed: int = SEED) -> dict:
    folder.mkdir(parents=True, exist_ok=True)
    file = folder / "pcb-01.png"
    image = render(seed)
    image.save(file)
    info = dict(name=file.name, width=image.width, height=image.height, mode=image.mode,
                source="synthetic", purpose="illustrative", seed=seed,
                sha256=hashlib.sha256(file.read_bytes()).hexdigest(), bytes=file.stat().st_size)
    (folder / "asset_manifest.json").write_text(json.dumps(info, indent=2)+"\n")
    return info


if __name__ == "__main__":
    print(generate())
