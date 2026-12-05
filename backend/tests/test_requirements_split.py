"""1.6.19 (H-14): lo que instala Vercel no trae paquetes que solo sirven para pruebas."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TEST_ONLY = ("pytest", "pytest-asyncio")


def _packages(path: Path):
    lines = [l.split("#")[0].strip() for l in path.read_text().splitlines()]
    return {l.split(">")[0].split("=")[0].split("[")[0].strip().lower() for l in lines if l and not l.startswith("-")}


def test_production_requirements_have_no_test_packages():
    assert not set(TEST_ONLY) & _packages(ROOT / "requirements.txt")


def test_dev_requirements_add_tests_on_top_of_production():
    dev = (ROOT / "requirements-dev.txt").read_text()
    assert "-r requirements.txt" in dev
    assert set(TEST_ONLY) <= _packages(ROOT / "requirements-dev.txt")


def test_ci_installs_dev_requirements():
    ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text()
    assert "pip install -r requirements-dev.txt" in ci
