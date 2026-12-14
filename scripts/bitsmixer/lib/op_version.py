"""An op's version, from its op.json: an oracle that writes a graph runs each op at the version it
has, so a raised version changes the graph it writes and no oracle's code"""
import json
from pathlib import Path

OPS = Path(__file__).resolve().parents[3] / "src-shared" / "ops"
_versions = {}


def op_version(op_id):
    if not _versions:
        for file in OPS.glob("*/*/op.json"):
            spec = json.loads(file.read_text(encoding="utf-8"))
            _versions[spec["id"]] = spec["version"]
    return _versions[op_id]
