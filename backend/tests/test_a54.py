"""The read-only check and actual A1 writes must agree, including at equality."""
import pytest

from backend.app.vision import inspection
from backend.tests.test_a1 import post, check_error
from scripts.quota import report


@pytest.fixture
def archive(tmp_path, monkeypatch):
    root = tmp_path / "data/outputs/a1"
    monkeypatch.setattr(inspection, "OUTPUT", root)
    return root


def test_empty_preview_uses_configured_limits_without_mkdir(archive, monkeypatch):
    monkeypatch.setattr(inspection, "MAX_BYTES", 1000)
    monkeypatch.setattr(inspection, "MAX_PIXELS", 2000)
    current = inspection.quota()
    assert (current.used, current.allowance) == (0, 2_020_000)
    assert not archive.parent.parent.exists()


@pytest.mark.parametrize("extra,short", [(0, 0), (1, 0), (0, 1), (1, 1)])
def test_margins_and_http(archive, monkeypatch, capsys, extra, short):
    folder = archive / "example"
    folder.mkdir(parents=True)
    (folder / "reference.png").write_bytes(b"abc")
    (folder / "result.tmp").write_bytes(b"x" * extra)
    allowance = 2 * inspection.MAX_BYTES + 9 * inspection.MAX_PIXELS + 2_000_000
    monkeypatch.setattr(inspection, "OUTPUT_LIMIT", allowance + 3)
    disk = inspection.shutil.disk_usage(archive)
    free = inspection.DISK_FLOOR + allowance - short
    monkeypatch.setattr(inspection.shutil, "disk_usage", lambda path: disk._replace(free=free))
    q = inspection.quota()
    assert (q.archive_margin, q.disk_margin) == (-extra, -short)
    assert report() == int(bool(extra or short))
    text = capsys.readouterr().out
    assert ("归档配额不足" in text) == bool(extra)
    assert ("磁盘余量不足" in text) == bool(short)
    if extra or short:
        response = post(b"bad", b"bad")
        check_error(response, 507, "storage_limit")
        assert q.blocked_by in response.json()["message"]
    else:
        # Both margins exactly zero: decoding is reached.
        check_error(post(b"bad", b"bad"), 422, "invalid_png")
    assert list(archive.iterdir()) == [folder]


@pytest.mark.parametrize("level", ["root", "folder", "file"])
def test_symlinks_never_followed(archive, level, capsys):
    link = {"root": archive, "folder": archive / "record",
            "file": archive / "record/private.png"}[level]
    link.parent.mkdir(parents=True)
    link.symlink_to("missing")
    assert report() == 2
    message = capsys.readouterr().out
    assert "未知" in message and "private" not in message
    check_error(post(b"bad", b"bad"), 500, "unsafe_output")


def test_unreadable_is_not_empty(archive, monkeypatch, capsys):
    def denied(path):
        raise PermissionError("private path")

    monkeypatch.setattr(inspection.shutil, "disk_usage", denied)
    assert report() == 2
    text = capsys.readouterr().out
    assert "未知" in text and "private" not in text
    assert not archive.exists()
