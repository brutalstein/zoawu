"""Which parts of a person are made, which are owed, and which are on their way from Epic's service.

A person is made part by part, and after a change only what differs is made again. The same bookkeeping serves the
room where a person is made and the scenes in which they play.
"""

import json
import os
import time

from desk import write_json


class Making:
    PARTS = ["body", "face", "head", "skin", "eyes", "makeup", "wear", "clothes", "textures", "rig"]
    STILL = PARTS[:-1]  # who does not move needs no joints
    # What a part stands on: when that is made again, so is the part.
    NEEDS = {"face": ["body"], "rig": ["body", "face"], "textures": ["skin"]}
    # Minutes at Epic's service. With the Studio open the joints wait until something moves: whoever has them takes half a minute
    # to be reshaped. The full skin stands in nobody's way, so it comes by itself as soon as the hands rest.
    LATE = ["textures", "rig"]
    EARLY = [p for p in PARTS if p not in ("textures", "rig")]
    SERVICE = 420  # s that Epic's service may take

    def __init__(self, person, out, shelf, log):
        self.person, self.log = person, log
        self.file = os.path.join(out, "made.json")  # the parts that the saved person already has
        self.signed = os.path.join(shelf, "signed-in")  # the service knows this computer, so nothing asks for a password by surprise
        self.done, self.unsaved = {}, False
        self.coming, self.refused = {}, None  # what is on its way from the service: part -> what was asked for, and of whom
        if person.known and os.path.exists(self.file):
            with open(self.file, encoding="utf-8") as f:
                self.done = json.load(f)
            person.rigged = "rig" in self.done
            self.done.pop("wear", None)  # the keys of what is worn are only known in the session that chose it
            if self.done.pop("clothes", None):
                self.done["clothes"] = None  # something is on, but what?

    def differs(self, recipe, part):
        return recipe.get(part, {}) != self.done.get(part, {})

    def make(self, recipe, parts):
        """A generator of the parts that differ: each is named, and made when somebody asks for the next."""
        for part in parts:
            if part in self.LATE or not self.differs(recipe, part):
                continue
            yield part
            for old in [part] + [p for p in self.PARTS if part in self.NEEDS.get(p, [])]:
                self.done.pop(old, None)
            t, data = time.time(), recipe.get(part, {})
            getattr(self.person, part)(data)
            self.done[part] = data
            self.unsaved = True
            self.log.append(f"{part}: {time.time() - t:.2f} s")

    def owed(self, recipe):
        """What only the service can give."""
        return [p for p in self.LATE if recipe.get(p) and recipe[p] != self.done.get(p)]

    def order(self, recipe, parts):
        """Asks the service for what is owed of these parts. Joints need the full skin first. Gives back what is waited for."""
        late = [p for p in self.owed(recipe) if p in parts]
        if "rig" in late and "textures" not in late and not self.person.asset.get_editor_property("has_high_resolution_textures"):
            late.insert(0, "textures")
        for part in late:
            if part not in self.coming:
                self.send(part, recipe[part] if part in recipe else {"size": "RES2K"})
        return late

    def send(self, part, data):
        """The service works from who the person is now."""
        getattr(self.person, part)(data)
        if part in self.done:
            del self.done[part]
            self.unsaved = True
        self.coming[part] = {"data": data, "of": {p: self.done.get(p) for p in ("body", "face", "skin")}, "since": time.time()}

    def arrived(self):
        """The parts that came from the service since the last look."""
        came = []
        for part, order in list(self.coming.items()):
            took = time.time() - order["since"]
            if self.person.has(part):
                del self.coming[part]
                came.append(part)
                self.done[part] = order["data"]
                # What came belongs to who the person was. Whoever was changed meanwhile is made again.
                for old in [p for p in self.NEEDS[part] if order["of"][p] != self.done.get(p)]:
                    self.done.pop(old, None)
                    self.done.pop(part, None)
                self.unsaved = True
                self.log.append(f"{part}: {took:.0f} s at the service")
                with open(self.signed, "w", encoding="utf-8"):
                    pass
            elif took > self.SERVICE:
                self.refused = order["data"]
                self.coming.clear()
                raise RuntimeError("Epic's service gave no joints or no skin. Is somebody signed in?")
        return came

    def keep(self):
        """The person goes to disk."""
        if self.unsaved:
            self.person.save()
            write_json(self.file, {part: self.done[part] for part in self.PARTS if part in self.done})
            self.unsaved = False
