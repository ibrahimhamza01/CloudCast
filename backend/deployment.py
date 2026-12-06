"""Derive the release inventory and build exclusions from the artifact registry."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re

import pandas as pd

from backend.config import Config
from backend.routes.frontend import RESEARCH_REPORT_PATH
from backend.services.artifacts import ArtifactStore, SPECS
from backend.services.dataset import DatasetService

MANIFEST = "backend/runtime_manifest.json"
DATASET = "data/processed/azure_llm_one_minute.csv"
METADATA = "data/processed/azure_llm_one_minute_metadata.json"
NOTICE = "data/ATTRIBUTION.md"
RUNTIME_SCRIPTS = ("scripts/10_lm_estimation.py", "scripts/13_forecast_function.py")
BEGIN = "# BEGIN GENERATED RUNTIME FILES"
END = "# END GENERATED RUNTIME FILES"
ABSOLUTE_PATH = re.compile(r"^(?:[A-Za-z]:|[/\\]|file:)", re.IGNORECASE)
ASSET_PATH = re.compile(r'''(?:src|href)=["'](/assets/[^"']+)["']''')


def runtime_paths() -> tuple[str, ...]:
    return tuple(sorted({METADATA, NOTICE, *RUNTIME_SCRIPTS, *(spec.relative_path for spec in SPECS)}))


def _file(root: Path, name: str) -> Path:
    path = root / name
    if path.resolve() != root.resolve() / name or not path.is_file():
        raise ValueError(f"Missing or unsafe runtime file: {name}")
    return path


def _record(root: Path, name: str) -> dict:
    path = _file(root, name)
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    return {"bytes": path.stat().st_size, "sha256": digest}


def manifest_problems(root: Path) -> list[str]:
    try:
        manifest = json.loads(_file(root, MANIFEST).read_text(encoding="utf-8"))
        records = manifest["files"]
        names = runtime_paths()
        if manifest["version"] != 1 or not isinstance(records, dict) or set(records) != set(names):
            return ["Runtime manifest does not match the artifact registry."]
    except (OSError, ValueError, KeyError, TypeError):
        return ["Runtime manifest is missing or invalid."]

    for name in names:
        try:
            if _record(root, name) == records[name]:
                continue
        except (OSError, ValueError):
            pass
        return ["A required runtime file is missing or failed integrity validation."]
    return []


def frontend_problems(dist: Path) -> list[str]:
    try:
        entry = _file(dist, "index.html").read_text(encoding="utf-8")
        _file(dist, "favicon.svg")
        assets = ASSET_PATH.findall(entry)
        build = json.loads(_file(dist, ".vite/manifest.json").read_text(encoding="utf-8"))
        if not assets or not build["index.html"]["isEntry"]:
            raise ValueError("Missing frontend entry assets")
        referenced = {asset.lstrip("/") for asset in assets}
        for item in build.values():
            referenced.update((item["file"], *item.get("css", []), *item.get("assets", [])))
        for asset in referenced:
            if not asset.startswith("assets/"):
                raise ValueError("Unexpected frontend asset path")
            _file(dist, asset)
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return ["Compiled frontend files are missing or invalid."]

    try:
        with _file(dist, RESEARCH_REPORT_PATH).open("rb") as report:
            if report.read(5) != b"%PDF-":
                raise ValueError("Missing PDF signature")
    except (OSError, ValueError):
        return ["Final research report PDF is missing or invalid."]
    return []


def _contains_absolute_path(value: object) -> bool:
    if isinstance(value, dict):
        return any(_contains_absolute_path(item) for item in value.values())
    if isinstance(value, list):
        return any(_contains_absolute_path(item) for item in value)
    return isinstance(value, str) and bool(ABSOLUTE_PATH.match(value))


def validate_schemas(root: Path) -> None:
    metadata_path = _file(root, METADATA)
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    if _contains_absolute_path(metadata):
        raise ValueError("Processed metadata contains an absolute path.")
    dataset = DatasetService(_file(root, DATASET), metadata_path)
    dataset.load()
    if not dataset.ready or not dataset.summary()["quality"].get("metadata_sha256_matches"):
        raise ValueError("Processed dataset or its metadata checksum is invalid.")

    store = ArtifactStore(root)
    for spec in SPECS:
        path = _file(root, spec.relative_path)
        if spec.kind == "json":
            store.get_json(spec.key)
        else:
            columns = pd.read_csv(path, nrows=0).columns
            if missing := set(spec.columns).difference(columns):
                raise ValueError(f"Missing columns in {spec.relative_path}: {', '.join(sorted(missing))}")


def _ignore_rules(paths: list[str], *, docker: bool) -> str:
    parents = {str(parent) for name in paths for parent in PurePosixPath(name).parents if str(parent) != "."}
    rules = [BEGIN]
    for parent in sorted(parents):
        rules.append(f"!{parent}/")
        if docker:
            # Docker exceptions match descendants through the parent directory.
            rules.append(f"{parent}/**")
    rules.extend(f"!{name}" for name in paths)
    return "\n".join([*rules, END])


def sync_rules(root: Path, *, check: bool) -> None:
    runtime = runtime_paths()
    for filename, prefixes in ((".gitignore", ("data/processed/", "outputs/")), (".dockerignore", ("data/", "outputs/", "scripts/"))):
        path = root / filename
        before = path.read_text(encoding="utf-8")
        start, end = before.index(BEGIN), before.index(END) + len(END)
        generated = _ignore_rules([name for name in runtime if name.startswith(prefixes)], docker=filename == ".dockerignore")
        after = before[:start] + generated + before[end:]
        if check:
            if before != after:
                raise ValueError(f"Generated rules are out of date in {filename}.")
        else:
            path.write_text(after, encoding="utf-8", newline="\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--write", action="store_true", help="Regenerate the release manifest and exclusion rules")
    action.add_argument("--check", action="store_true", help="Verify repository inputs and generated exclusion rules")
    action.add_argument("--image", action="store_true", help="Verify the assembled runtime image")
    action.add_argument("--list", action="store_true", help="Print exact runtime paths for Git")
    args = parser.parse_args()
    root = Config.REPO_ROOT
    names = runtime_paths()
    if args.list:
        print("\n".join(names))
        return
    validate_schemas(root)
    if args.write:
        inventory = {"version": 1, "files": {name: _record(root, name) for name in names}}
        (root / MANIFEST).write_text(json.dumps(inventory, indent=2) + "\n", encoding="utf-8", newline="\n")
        sync_rules(root, check=False)
    problems = manifest_problems(root)
    if args.check:
        sync_rules(root, check=True)
    if args.image:
        problems.extend(frontend_problems(Config.FRONTEND_DIST))
        packaged = {path.relative_to(root).as_posix() for folder in ("data", "outputs", "scripts") for path in (root / folder).rglob("*") if path.is_file()}
        if packaged != set(names):
            problems.append("Packaged data, outputs, or scripts differ from the runtime inventory.")
    if problems:
        parser.exit(1, "\n".join(problems) + "\n")
    print(f"Validated {len(names)} runtime files ({sum((root / name).stat().st_size for name in names):,} bytes).")


if __name__ == "__main__":
    main()
