"""Run one local pair without a web server."""
import argparse
import json
from pathlib import Path
import sys
from uuid import uuid4

import cv2
from pydantic import ValidationError

from .vision.baseline import Config
from .vision.inspection import OUTPUT, ROOT, Problem, inspect_pair


def main():
    parser = argparse.ArgumentParser(description="微鉴 · 单对已对齐 PNG 差分")
    parser.add_argument("reference", type=Path)
    parser.add_argument("sample", type=Path)
    parser.add_argument("--threshold", type=int, default=35)
    parser.add_argument("--kernel", type=int, default=3)
    parser.add_argument("--min-area", type=int, default=12)
    parser.add_argument("--synthetic-seed", type=int, help="声明合成来源，不参与计算")
    args = parser.parse_args()
    try:
        config = Config(threshold=args.threshold, kernel=args.kernel, min_area=args.min_area)
        with args.reference.open("rb") as ref, args.sample.open("rb") as sample:
            result = inspect_pair(ref, sample, config, args.synthetic_seed)
        print(result.model_dump_json(indent=2))
        print((OUTPUT / result.id / "result.json").relative_to(ROOT), file=sys.stderr)
        return 0
    except Problem as exc:
        code, message = exc.code, str(exc)
    except ValidationError:
        code, message = "invalid_config", "检查阈值、奇数核与最小面积"
    except (OSError, cv2.error):
        code, message = "processing_failed", "检查文件可读性、磁盘与输出权限"
    print(json.dumps(dict(verdict="ERROR", code=code, message=message, request_id=uuid4().hex),
                     ensure_ascii=False), file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
