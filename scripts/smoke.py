"""Run the unchanged app from a disposable project tree, including the restart."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "data/cache"


def source_files(folder, names):
    skip = shutil.ignore_patterns("__pycache__", ".pytest_cache", "node_modules",
                                  "dist", ".env*", ".DS_Store", "*.log")(folder, names)
    if any((Path(folder) / name).is_symlink() for name in set(names) - skip):
        raise SystemExit("回归源码中发现软链接，停止复制")
    return skip


def prepare(work):
    # Copy only source, the A0 specimen and test inputs. No runtime data, dist or logs.
    for name in ("backend", "scripts", "frontend", "experiments/configs"):
        source = ROOT / name
        if source.resolve() != source:
            raise SystemExit("回归源码目录不允许软链接")
        shutil.copytree(source, work / name, ignore=source_files)
    for name in ("data/samples/a0/asset_manifest.json", "data/samples/a0/pcb-01.png",
                 "experiments/results/A1-clean.json", "experiments/results/A1-defect.json",
                 "experiments/results/A1-faint.json", "experiments/results/A1-glare.json",
                 "experiments/results/A4-noise.json", "experiments/results/A5.2-difference.json"):
        target = work / name
        if (ROOT / name).resolve() != ROOT / name:
            raise SystemExit("回归输入不允许软链接")
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / name, target)
    (work / "data/cache").mkdir()
    for name in (".venv", "frontend/node_modules", "data/cache/npm-cli"):
        if (ROOT / name).is_dir():
            (work / name).symlink_to(ROOT / name, target_is_directory=True)


def main():
    if CACHE.resolve() != CACHE:
        raise SystemExit("回归目录不允许软链接")
    CACHE.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=CACHE, prefix="smoke-") as directory:
        work = Path(directory)
        print("Smoke:", work.relative_to(ROOT), flush=True)
        prepare(work)
        env = dict(os.environ, MICROSIGHT_SMOKE_ROOT=directory, TMPDIR=str(work / "data/cache"),
                   npm_config_offline="true", no_proxy="127.0.0.1,localhost",
                   PYTHONDONTWRITEBYTECODE="1", OPEN_BROWSER="0")
        for key in ("PYTHONPATH", "PYTHONHOME", "PYTHONOPTIMIZE", "A32_RESTART", "A1_ID"):
            env.pop(key, None)
        result = subprocess.run(["scripts/run_smoke.sh"], cwd=work, env=env)
        if result.returncode:
            raise SystemExit(result.returncode)
        if os.getenv("SMOKE_KEEP_SHOTS") == "1":
            shots = Path(tempfile.mkdtemp(dir=CACHE, prefix="shots-"))
            (work / "design/shots/smoke").rename(shots / "smoke")
            print("Screenshots:", (shots / "smoke").relative_to(ROOT))
    print("PASS removed temporary smoke tree")


if __name__ == "__main__":
    main()
