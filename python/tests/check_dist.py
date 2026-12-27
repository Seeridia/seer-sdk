"""Build and install each distribution in its own clean uv environment."""

import json
import os
import subprocess
import sys
import tempfile
import tomllib
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    version = tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]["version"]
    workspace = ROOT.parent / "package.json"
    if workspace.is_file():
        assert version == json.loads(workspace.read_text())["version"]
    with tempfile.TemporaryDirectory(prefix="seer-python-") as tmp:
        work = Path(tmp)

        def run(*args: str | Path) -> None:
            subprocess.run(args, cwd=work, check=True)

        def environment(name: str) -> Path:
            target = work / name
            run("uv", "venv", "--python", sys.executable, target)
            return target / ("Scripts/python.exe" if os.name == "nt" else "bin/python")

        # uv builds the wheel from the sdist, so broken source manifests fail here.
        run("uv", "build", "--no-sources", "--out-dir", work, ROOT)
        (wheel,) = work.glob("seer_authority-*.whl")
        (source,) = work.glob("seer_authority-*.tar.gz")
        with zipfile.ZipFile(wheel) as archive:
            files = archive.namelist()
            assert "seer_authority/py.typed" in files
            assert "seer_authority/management.py" in files
            assert "seer_authority/_management.json" in files
            assert any(path.endswith(".dist-info/licenses/LICENSE") for path in files)
            assert all(path.startswith(("seer_authority/", "seer_authority-")) for path in files)

        base = environment("starlette")
        run("uv", "pip", "install", "--python", base, source)
        run(
            base,
            "-I",
            "-B",
            "-c",
            "from importlib.util import find_spec; from importlib.metadata import version; "
            "from seer_authority import create_auth, ManagementClient, ManagementError; "
            f"assert version('seer-authority') == {version!r}; assert find_spec('fastapi') is None",
        )
        python = environment("fastapi")
        run(
            "uv",
            "pip",
            "install",
            "--python",
            python,
            f"{wheel}[fastapi]",
            "pytest>=8",
            "pytest-asyncio>=0.25",
        )
        run("uv", "pip", "check", "--python", python)
        tests = [ROOT / "tests"]
        example = ROOT.parent / "examples" / "fastapi" / "test_app.py"
        if example.is_file():
            tests.append(example)
        run(
            python,
            "-I",
            "-B",
            "-m",
            "pytest",
            "-c",
            ROOT / "pyproject.toml",
            "-q",
            "-p",
            "no:cacheprovider",
            *tests,
        )
        print(f"Verified {source.name} and {wheel.name} in clean uv environments.")


if __name__ == "__main__":
    main()
