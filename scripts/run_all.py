"""Regenerate the CloudCast analysis by running Scripts 01–15 in order.

Run from the project root: python scripts/run_all.py
Requires the project's dependencies and original raw datasets.
"""

import os
import subprocess
import sys
import time
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
ROOT = SCRIPTS_DIR.parent


def main():
    """Validate the pipeline, run each stage, and stop on the first failure."""
    stages = []
    for number in range(1, 16):
        matches = sorted(SCRIPTS_DIR.glob(f"{number:02d}_*.py"))
        if len(matches) != 1:
            print(
                f"ERROR: Expected exactly one {number:02d}_*.py in "
                f"{SCRIPTS_DIR}; found {len(matches)}: "
                f"{', '.join(p.name for p in matches) or '(none)' }",
                file=sys.stderr,
            )
            return 1
        stages.append(matches[0])

    env = os.environ.copy()
    env["MPLBACKEND"] = "Agg"
    env["PYTHONUNBUFFERED"] = "1"

    print(f"CloudCast project: {ROOT}", flush=True)
    print(f"Python: {sys.executable}", flush=True)
    print("Running all 15 stages in order. Existing outputs may be overwritten.", flush=True)
    start = time.perf_counter()

    for index, script in enumerate(stages, start=1):
        print(f"\n{'=' * 72}\n[{index:02d}/15] {script.name}\n{'=' * 72}", flush=True)
        stage_start = time.perf_counter()
        try:
            subprocess.run(
                [sys.executable, "-u", str(script)],
                cwd=ROOT,
                env=env,
                check=True,
            )
        except subprocess.CalledProcessError as exc:
            print(
                f"\nFAILED: {script.name} (exit code {exc.returncode}). "
                f"Stopped after {index - 1} completed stages. "
                "See the error above; later stages were not executed.",
                file=sys.stderr,
            )
            return 1
        except OSError as exc:
            print(f"ERROR: Could not launch {script.name}: {exc}", file=sys.stderr)
            return 1
        print(f"PASS: {script.name} ({time.perf_counter() - stage_start:.1f} s)", flush=True)

    print(f"\nSUCCESS: All 15 scripts completed in {time.perf_counter() - start:.1f} s.", flush=True)
    print(f"Results directory: {ROOT / 'outputs'}", flush=True)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("\nPipeline interrupted. Later stages were not run.", file=sys.stderr)
        sys.exit(130)
