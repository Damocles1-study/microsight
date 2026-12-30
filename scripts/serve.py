"""Own a loopback socket before writing state or opening a browser."""
import os
from pathlib import Path
import socket
import signal
import subprocess
import sys
import time
from threading import Thread
from urllib.request import urlopen

import uvicorn

from .quota import report

port = int(sys.argv[1])
if not 1024 <= port <= 65535:
    sys.exit("端口须在 1024–65535 之间")
address = ("127.0.0.1", port)
url = f"http://127.0.0.1:{port}"
state = Path(f"data/logs/{port}.pid")


def open_ready():
    for _ in range(60):
        try:
            with urlopen(url + "/api/v1/health", timeout=1) as result:
                if result.status == 200:
                    subprocess.run(["open", url], check=False)
                    return
        except OSError:
            time.sleep(.1)


# Uvicorn replays SIGTERM after shutdown. Convert it to a normal exit so
# the finally block always removes the PID file, including on Ctrl+C.
def finish(signum, frame):
    raise SystemExit(0)


signal.signal(signal.SIGTERM, finish)
signal.signal(signal.SIGINT, finish)
with socket.socket() as sock:
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        sock.bind(address)
        sock.listen(64)
    except OSError:
        sys.exit(f"无法绑定 {url}，请换端口，如 PORT=8132 scripts/start.sh")
    state.write_text(str(os.getpid()))
    try:
        report()
        if os.getenv("OPEN_BROWSER", "1") == "1":
            Thread(target=open_ready, daemon=True).start()
        config = uvicorn.Config("backend.app.main:app", host=address[0], port=port,
                                access_log=False, proxy_headers=False)
        uvicorn.Server(config).run(sockets=[sock])
    finally:
        state.unlink(missing_ok=True)
