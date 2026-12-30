"""Read-only A1 capacity check for the terminal. Never starts a service."""
from backend.app.vision import inspection


def report() -> int:
    try:
        current = inspection.quota()
    except (inspection.Problem, OSError) as exc:
        reason = str(exc) if isinstance(exc, inspection.Problem) else "请核对输出目录和读取权限"
        print(f"A1 配额未知 · {reason}", flush=True)
        return 2

    print(f"A1 归档已用 {current.used:,} / {inspection.OUTPUT_LIMIT:,} 字节 · 单次预留 {current.allowance:,} 字节")
    print(f"扣除预留后 · 归档余量 {current.archive_margin:,} 字节 · "
          f"磁盘余量（另扣 {inspection.DISK_FLOOR // 10**9} GB） {current.disk_margin:,} 字节")
    if current.blocked_by:
        print(f"新检测受限 · {current.blocked_by}。请保留原图、归档和数据库。", flush=True)
        return 1
    print("当前满足新检测空间要求，提交时会重新检查。", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(report())
