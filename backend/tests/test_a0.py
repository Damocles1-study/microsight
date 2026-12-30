import asyncio
from datetime import datetime
from hashlib import sha256

import pytest
import httpx
from PIL import Image

from backend.app.main import app
from backend.app.vision.synthetic import generate


@pytest.fixture
def client():
    class LocalClient:
        @staticmethod
        def get(path, **kwargs):
            async def request():
                transport = httpx.ASGITransport(app=app)
                async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1:8131") as http:
                    return await http.get(path, **kwargs)
            return asyncio.run(request())
    return LocalClient()


def test_health(client):
    r = client.get("/api/v1/health", headers={"Origin": "http://127.0.0.1:8131"})
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
    body = r.json()
    assert set(body) == {"service", "version", "status", "checked_at"}
    assert body["service"] == "MicroSight" and body["version"] == app.version
    assert body["status"] == "ok" and datetime.fromisoformat(body["checked_at"]).tzinfo
    assert "/api/v1/health" in client.get("/api/v1/openapi.json").json()["paths"]


@pytest.mark.parametrize("headers", [{"Host": "untrusted.invalid"}, {"Origin": "null"},
                                    [("Origin","http://127.0.0.1:8131"), ("Origin","null")],
                                    {"Origin": "http://127.0.0.1:9000"}])
def test_local_only(client, headers):
    r = client.get("/api/v1/health", headers=headers)
    assert r.status_code == 403
    assert r.json()["request_id"] == r.headers["x-request-id"]
    assert "access-control-allow-origin" not in r.headers


@pytest.mark.parametrize("path", ["/specimen/other", "/data/logs/server.log",
                                  "/api/v1/jobs", "/specimen/%2e%2e/MASTER_SPEC.md"])
def test_no_other_files(client, path):
    r = client.get(path)
    assert r.status_code == 404
    assert set(r.json()) == {"request_id", "code", "message"}


def test_specimen(tmp_path):
    first = generate(tmp_path)
    assert first == generate(tmp_path)
    assert first["source"] == "synthetic"
    image = Image.open(tmp_path / first["name"])
    assert image.mode == "RGB" and image.size == (960, 720)
    assert max(image.getpixel((480, 360))) < 50
    for dx, dy in [(0,50), (0,-50), (50,0), (-50,0)]:
        red, _, blue = image.getpixel((480+dx, 360+dy))
        assert red > 85 and red > 1.6 * blue
    assert generate(tmp_path, seed=1)["sha256"] != first["sha256"]


def test_manifest(client):
    manifest = client.get("/specimen/asset_manifest.json").json()
    png = client.get("/specimen/pcb-01.png")
    assert png.headers["content-type"] == "image/png"
    assert sha256(png.content).hexdigest() == manifest["sha256"]
