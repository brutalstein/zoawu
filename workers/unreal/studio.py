"""The one worker that the Studio opens the editor with. ZOAWU_ROOM is a file that says which desk to sit at:
{"worker": "cast" | "world" | "film", "ZOAWU_RECIPE": …, "ZOAWU_OUT": …, "ZOAWU_DESK": …}. When that desk is done and the file names
another one by then, the editor goes on there: it takes most of a minute to open one, and no time to walk over.
"""

import importlib
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from desk import run  # noqa: E402

WORKERS = ("cast", "world", "film")


def rooms():
    before = None
    while True:
        with open(os.environ["ZOAWU_ROOM"], encoding="utf-8") as f:
            room = json.load(f)
        if room["worker"] not in WORKERS:
            return
        if not os.path.exists(room["ZOAWU_DESK"]):
            if room == before:
                return
            before = room
            continue
        before = room
        yield importlib.import_module(room["worker"]).Desk(room)


if __name__ == "__main__":
    run(rooms())
