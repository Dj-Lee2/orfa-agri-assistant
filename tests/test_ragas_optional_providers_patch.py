"""RAGAS 호환 패치는 예상한 평가 venv 소스만 바꿔야 한다."""
from types import SimpleNamespace

import pytest

from scripts.eval import patch_ragas_optional_providers as patch


def _install(monkeypatch, tmp_path, source=None, version="0.4.3"):
    target = tmp_path / "ragas" / "llms" / "base.py"
    target.parent.mkdir(parents=True)
    upstream = patch.OLD_IMPORT + "\nMULTIPLE_COMPLETION_SUPPORTED = [\n    OpenAI,\n    ChatVertexAI,\n    VertexAI,\n]\n"
    target.write_text(source if source is not None else upstream)
    distribution = SimpleNamespace(version=version, locate_file=lambda _: target)
    monkeypatch.setattr(patch.metadata, "distribution", lambda _: distribution)
    monkeypatch.setattr(patch.sys, "prefix", str(tmp_path))
    return target


def test_patch_is_idempotent_and_preserves_openai_provider(monkeypatch, tmp_path):
    target = _install(monkeypatch, tmp_path)
    patch.main()
    changed = target.read_text()
    assert "    OpenAI," in changed
    assert "    *_optional_vertexai_types," in changed
    assert "except ImportError:" in changed
    patch.main()
    assert target.read_text() == changed


def test_patch_refuses_an_unrecognized_version(monkeypatch, tmp_path):
    target = _install(monkeypatch, tmp_path, version="0.5.0")
    original = target.read_bytes()
    with pytest.raises(RuntimeError, match="버전"):
        patch.main()
    assert target.read_bytes() == original


def test_patch_refuses_unexpected_upstream_source(monkeypatch, tmp_path):
    target = _install(monkeypatch, tmp_path, source="# different upstream\n")
    with pytest.raises(RuntimeError, match="소스"):
        patch.main()
    assert target.read_text() == "# different upstream\n"


def test_patch_cannot_modify_an_inherited_system_package(monkeypatch, tmp_path):
    target = _install(monkeypatch, tmp_path)
    monkeypatch.setattr(patch.sys, "prefix", str(tmp_path / "another-venv"))
    original = target.read_bytes()
    with pytest.raises(RuntimeError, match="venv 밖"):
        patch.main()
    assert target.read_bytes() == original
