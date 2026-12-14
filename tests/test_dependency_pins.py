from pathlib import Path
import tomllib

ROOT = Path(__file__).resolve().parents[1]


def _requirement_lines(path: Path) -> list[str]:
    return [line.strip() for line in path.read_text().splitlines() if line.strip() and not line.startswith("#")]


def test_backend_requirements_are_exactly_pinned():
    for line in _requirement_lines(ROOT / "backend" / "requirements.txt"):
        assert "==" in line, line
        assert ">=" not in line and "~=" not in line, line


def test_pyproject_runtime_and_dev_dependencies_are_exactly_pinned():
    text = (ROOT / "pyproject.toml").read_text()
    dependency_lines = [line.strip().strip('",') for line in text.splitlines() if line.strip().startswith('"')]

    assert dependency_lines
    for dependency in dependency_lines:
        assert "==" in dependency, dependency
        assert ">=" not in dependency and "~=" not in dependency, dependency


def test_pyproject_runtime_dependencies_match_backend_requirements():
    pyproject = tomllib.loads((ROOT / "pyproject.toml").read_text())
    pyproject_dependencies = sorted(pyproject["project"]["dependencies"], key=str.lower)
    requirements = sorted(_requirement_lines(ROOT / "backend" / "requirements.txt"), key=str.lower)

    assert pyproject_dependencies == requirements
