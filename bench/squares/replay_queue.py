"""Compare two local CLI builds on identical, previously checked Squares files.

A throughput measurement only. No participant or model gets new attempts.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import statistics
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
CHECKER = HERE / "geometry_audit.py"
WORKER = """import json, os, sys
from pathlib import Path
from geometry_audit import audit_snapshot
key = sys.argv[1]
out = audit_snapshot(Path(key + ".json").read_bytes(), int(sys.argv[2]), key)
if out["status"] != "certified":
    raise ValueError(out["status"])
Path(os.environ["ROGUESCIENTIST_METRICS_FILE"]).write_text(
    json.dumps({"score": float(out["decimal"]["sideUpper"])}) + "\\n")
"""


def read_cases(manifest, n):
    report = json.loads(manifest.read_text())
    if hashlib.sha256(CHECKER.read_bytes()).hexdigest() != report["checkerSHA256"]:
        raise ValueError("checker differs from recorded audit")
    cases = {}
    for r in report["results"]:
        if r["n"] != n or r["status"] != "certified":
            continue
        path = (manifest.parent / r["candidate"]).resolve()
        if manifest.parent not in path.parents:
            raise ValueError("case outside audit directory")
        data = path.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if digest != r["sha256"]:
            raise ValueError("snapshot differs from recorded audit")
        cases[digest] = (data, float(r["decimal"]["sideUpper"]))
    return cases


def trial(cli, cases, n, slots, queue):
    with tempfile.TemporaryDirectory(prefix="rs-replay-") as folder:
        project = Path(folder) / "work"
        project.mkdir()
        shutil.copy(CHECKER, project)
        (project / "case.py").write_text(WORKER)
        for key, (data, _) in cases.items():
            (project / (key + ".json")).write_bytes(data)
        env = dict(os.environ, ROGUESCIENTIST_HOME=str(Path(folder) / "home"),
                   ROGUESCIENTIST_DISCOVERY="off", ROGUESCIENTIST_PROVIDERS="sim")
        env.pop("ROGUESCIENTIST_SESSION_ID", None)
        keys = list(cases)
        size = len(keys) if queue else slots
        scores = {}
        start = time.monotonic()
        for i in range(0, len(keys), size):
            cmd = [str(cli), "compute", "batch", "--json", "--runtime", "local"]
            if queue:
                cmd.extend(["--parallel", str(slots)])
            cmd.extend(["--vary", "case=" + ",".join(keys[i:i+size]), "--",
                        sys.executable, "case.py", "{case}", str(n)])
            run = subprocess.run(cmd, cwd=project, env=env, text=True,
                                 stdout=subprocess.PIPE, check=True)
            result = json.loads(run.stdout)
            if result["refused"]:
                raise ValueError("incomplete batch")
            for row in result["experiments"]:
                key = row["label"].removeprefix("case=")
                if key in scores or row["status"] != "completed":
                    raise ValueError("duplicate or unfinished job")
                scores[key] = row["score"]
        wall = time.monotonic() - start
        if scores != {k: score for k, (_, score) in cases.items()}:
            raise ValueError("results differ from the audit")
        return {"seconds": wall, "commands": len(keys) // size, "certified": len(scores)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="geometry.json from the audit")
    parser.add_argument("--before", type=Path, help="earlier bin/roguescientist")
    parser.add_argument("--cli", type=Path, default=HERE.parents[1] / "bin/roguescientist")
    parser.add_argument("--n", type=int, default=17)
    parser.add_argument("--slots", type=int, default=2)
    parser.add_argument("--pairs", type=int, default=3)
    args = parser.parse_args()
    cases = read_cases(args.manifest.resolve(), args.n)
    if args.slots < 2 or args.pairs < 1 or not cases or len(cases) % args.slots:
        parser.error("use at least one pair and at least two slots that divide the case count")
    results = {"separate": [], "queue": []}
    for i in range(args.pairs):
        for queue in ([True, False] if i % 2 else [False, True]):
            cli = args.cli if queue else args.before or args.cli
            results["queue" if queue else "separate"].append(
                trial(cli.resolve(), cases, args.n, args.slots, queue))
    print(json.dumps({arm: {"runs": runs, "medianSeconds": statistics.median(
        row["seconds"] for row in runs)} for arm, runs in results.items()}, indent=2))


if __name__ == "__main__":
    main()
