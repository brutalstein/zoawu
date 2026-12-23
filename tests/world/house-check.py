"""The forms of a house as the engine worker draws them, with no engine here."""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "workers" / "unreal"))
import house

print(json.dumps({stuff: {"points": form.points, "faces": form.faces} for stuff, form in house.draw(json.load(sys.stdin)).items()}))
