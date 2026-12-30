"""Studio example sources."""
import asyncio

import httpx

from backend.app.main import app
from backend.app.vision.pcb import generate


def test_studio_pair():
    async def check():
        images, _ = generate(2401)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                     base_url="http://127.0.0.1:8131/specimen/pair/") as client:
            for key in ("reference", "defect"):
                response = await client.get(key + ".png")
                assert response.status_code == 200
                assert response.headers["content-type"] == "image/png"
                assert response.content == images[key]
            for path in ("truth.json", "clean.png", "other.png"):
                assert (await client.get(path)).status_code == 404
    asyncio.run(check())
