"""A source download has no Git state. Never inspect any enclosing unrelated project."""
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def snapshot():
    if not (ROOT/'.git').exists():
        return None, None
    try:
        commit = subprocess.run(['git','rev-parse','--verify','-q','HEAD'],cwd=ROOT,
                                text=True,capture_output=True)
        status = subprocess.run(['git','status','--short'],cwd=ROOT,
                                text=True,capture_output=True)
    except OSError:
        return None, None
    return commit.stdout.strip() or None, bool(status.stdout) if not status.returncode else None
