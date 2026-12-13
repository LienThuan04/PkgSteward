# Python Ecosystem & Virtualenv Kit (`python-ecosystem-kit`)

Starter multi-ecosystem catalog plugin declaring Python project detection, virtual environment / tool cache cleanup targets, and hot-configurable PyPI preferences under PkgSteward Manifest v1.

- **Ecosystem:** `python`
- **Capabilities:** `project-analyzer`, `cleanup-rule`, `package-ecosystem`
- **Permissions:** `filesystem-read`, `cleanup-targets`
- **Entry:** `declarative` (`ecosystem.json`)
- **Contributes:**
  - `projectDetectors`: `pyproject.toml`, `requirements.txt`, `Pipfile`, `setup.py` + `uv.lock`, `poetry.lock`, `Pipfile.lock` + `.venv`, `venv`
  - `cleanupTargets`: `.venv`/`venv` (`dependency_store`, requires project signal) and `__pycache__`, `.pytest_cache`, `.mypy_cache`, `.ruff_cache` (`cache`)
  - `registries`: `pypi` (`https://pypi.org`, bound to `pypiRegistryOrigin` in plugin settings)
- **Install via CLI:** `pnpm plugin install python-ecosystem-kit`
