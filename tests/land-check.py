"""Heights of a land as the engine worker counts them, with no engine here."""
import json
import pathlib
import sys
import types

for name in ("unreal",):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "workers" / "unreal"))
import nature

ask = json.load(sys.stdin)
land = nature.Land(ask["shape"])
print(json.dumps([[land.shore(x, y), land.height(x, y)] for x, y in ask["points"]]))
