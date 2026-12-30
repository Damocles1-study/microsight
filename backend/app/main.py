from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.exceptions import HTTPException

from .api import batches, gallery, inspections, measurements, reports
from .vision.inspection import Problem
from .vision.synthetic import SAMPLES

DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
app = FastAPI(title="MicroSight", version="0.4.0", docs_url=None, redoc_url=None,
              openapi_url="/api/v1/openapi.json")


def error(status: int, code: str, message: str, rid: str):
    return JSONResponse(dict(code=code, message=message, request_id=rid), status_code=status)


@app.middleware("http")
async def local_only(request: Request, call_next):
    rid = uuid4().hex
    host = request.headers.get("host")
    port = request.scope["server"][1]
    allowed = {f"127.0.0.1:{port}", f"localhost:{port}"}
    if (host not in allowed or len(request.headers.getlist("host")) != 1
            or any(value != f"http://{host}" for value in request.headers.getlist("origin"))):
        response = error(403, "forbidden", "仅接受本机同源请求", rid)
    else:
        request.state.rid = rid
        length = request.headers.get("content-length", "")
        if request.method == "POST" and request.url.path.rstrip("/") in (
                "/api/v1/reviews", "/api/v1/batches") and (
                not length.isascii() or not length.isdecimal() or len(length) > 6
                or int(length) > 8192 or "transfer-encoding" in request.headers):
            code = "review_size" if request.url.path.rstrip("/").endswith("/reviews") else "batch_size"
            response = error(413, code, "请提交长度明确且不超过 8 KiB 的记录", rid)
        else:
            response = await call_next(request)
    response.headers["X-Request-ID"] = rid
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Content-Security-Policy"] = "default-src 'self'; frame-ancestors 'none'"
    response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(HTTPException)
async def http_error(request: Request, exc: HTTPException):
    return error(exc.status_code, f"http_{exc.status_code}", "资源不存在或请求不受支持", request.state.rid)


@app.exception_handler(Problem)
async def inspection_error(request: Request, exc: Problem):
    return error(exc.status, exc.code, str(exc), request.state.rid)


@app.exception_handler(RequestValidationError)
async def invalid_request(request: Request, exc: RequestValidationError):
    return error(422, "invalid_request", "请检查路径和参数范围", request.state.rid)


app.include_router(inspections.router)
app.include_router(gallery.router)
app.include_router(reports.router)
app.include_router(batches.router)
app.include_router(measurements.router)


class Health(BaseModel):
    service: str
    version: str
    status: str
    checked_at: datetime


@app.get("/api/v1/health", response_model=Health)
async def health():
    return Health(service=app.title, version=app.version, status="ok",
                  checked_at=datetime.now(timezone.utc))


@app.get("/specimen/pcb-01.png", include_in_schema=False)
def illustration():
    return resource("pcb-01.png")


@app.get("/specimen/asset_manifest.json", include_in_schema=False)
def manifest():
    return resource("asset_manifest.json")


def resource(name: str):
    file = SAMPLES / name
    if not file.is_file() or file.is_symlink():
        raise HTTPException(404)
    return FileResponse(file)


if DIST.is_dir():
    app.mount("/", StaticFiles(directory=DIST, html=True))
