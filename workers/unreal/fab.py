"""Ready clothes from Fab, Epic's market, fetched with the tool that Epic put into the editor for it.

What was fetched once stays on this computer: the package lies on the shelf that all games share, so the next
game takes it from there and asks nobody. Nothing here pays: only what is free is looked for, and only that is fetched.
The texts of a listing are somebody else's words. They are shown, never followed.
"""

import json
import os
import shutil
import tempfile
import time

import unreal

from desk import write_json

TOOL = "FabToolset.FabToolset"
HOME = "/Game/Fab/MetaHuman"  # where Epic's importer puts a package
OTHERS = {"Humans", "Head", "Grooms", "Characters & Creatures", "Creatures & Monsters", "Unreal Engine"}  # people, hair and kits
LIMIT = 600  # s that one package may take


class Refused(Exception):
    """Fab said no. `need` is what the person at the Studio can do about it."""

    def __init__(self, text):
        super().__init__(text)
        self.need = "sign-in" if "signed in" in text else "terms" if "EULA" in text or "License Agreement" in text else None


def ask(tool, **args):
    answer = unreal.ToolsetRegistry.execute_tool(TOOL, tool, json.dumps(args))
    until = time.monotonic() + LIMIT
    while not answer.is_complete:
        if time.monotonic() >= until:
            raise Refused(f"{tool} did not answer in time")
        yield
    if answer.error:
        raise Refused(str(answer.error))
    return json.loads(json.loads(answer.value)["returnValue"])


def wardrobe(folder=HOME):
    """The things to wear that this game has: package name -> asset."""
    found = unreal.AssetRegistryHelpers.get_asset_registry().get_assets_by_path(folder, recursive=True) or []
    return {str(a.package_name): a for a in found if str(a.asset_class_path.asset_name) == "MetaHumanWardrobeItem"}


def folder_of(listing):
    """Where Epic's tool downloads to."""
    return os.path.join(tempfile.gettempdir(), "FabLibrary", listing)


def folder_size(folder):
    total = 0
    for at, _, files in os.walk(folder):
        for f in files:
            try:
                total += os.path.getsize(os.path.join(at, f))
            except OSError:
                pass
    return total


def packages_in(folder):
    return [os.path.join(at, f) for at, _, files in os.walk(folder) for f in files if f.endswith(".mhpkg")]


def there(item):
    return unreal.EditorAssetLibrary.does_asset_exist(item)


def package(shelf, listing):
    return os.path.join(shelf, "clothes", f"{listing}.mhpkg")


def unpack(file):
    """From the shelf into this game. The network is not needed."""
    task = unreal.AssetImportTask()
    for key, value in {"filename": file, "destination_path": HOME, "automated": True, "save": True}.items():
        task.set_editor_property(key, value)
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])


def bring(pieces, shelf):
    """What somebody wears comes into this game from the shelf, at once."""
    for file in {package(shelf, p["from"]) for p in pieces if p.get("from") and not there(p["item"])}:
        if os.path.exists(file):
            unpack(file)


class Fab:
    def __init__(self, out, shelf, export):
        self.found_file, self.shelf, self.export = os.path.join(out, "fab.json"), shelf, export
        self.cards_file = os.path.join(shelf, "clothes.json")  # listing -> what it is, and what came with it
        self.found, self.cursor, self.words = [], None, None
        self.heard = {"look": None, "sign": None, "fetch": {}}
        self.at_work, self.filled, self.unsettled = {}, set(), set()
        self.importing = None  # one after the other: what is new in the wardrobe belongs to the one that is being fetched
        self.told = {"n": 0, "looking": False, "signing": False, "coming": {}, "came": {}, "owed": [], "need": None, "problem": None}

    # ---- the shelf

    def cards(self):
        try:
            with open(self.cards_file, encoding="utf-8") as f:
                return json.load(f)
        except FileNotFoundError:
            return {}

    def put(self, listing, card):
        os.makedirs(self.shelf, exist_ok=True)
        write_json(self.cards_file, {**self.cards(), listing: card})

    def learn(self, sewn):
        """The knobs of a piece show only when it is worn. The shelf remembers them, so that whoever dresses somebody later knows its colours."""
        for listing, card in self.cards().items():
            pieces = [{**piece, "knobs": sewn.get(piece["item"], piece.get("knobs"))} for piece in card.get("pieces", [])]
            if any(piece["knobs"] for piece in pieces) and pieces != card["pieces"]:
                self.put(listing, {**card, "pieces": pieces})

    # ---- what is asked for

    def hear(self, wish):
        """The orders of the desk that are new."""
        look, sign = wish.get("look"), wish.get("sign")
        if look and look["n"] != self.heard["look"]:
            self.heard["look"] = look["n"]
            self.begin("look", self.look(look["words"], look.get("more", False)))
        for listing, n in wish.get("fetch", {}).items():
            if self.heard["fetch"].get(listing) != n:
                self.heard["fetch"][listing] = n
                self.begin(listing, self.fetch(listing))
        if sign and sign != self.heard["sign"]:
            self.heard["sign"] = sign
            self.begin("sign", self.sign())

    def fill(self, pieces):
        """What somebody of this game wears and the game does not have comes from the shelf, once and unasked."""
        for piece in pieces:
            listing = piece.get("from")
            if listing and listing not in self.filled and not there(piece["item"]) and os.path.exists(package(self.shelf, listing)):
                self.filled.add(listing)
                self.begin(listing, self.fetch(listing))

    def begin(self, name, steps):
        self.at_work[name] = steps
        self.told["problem"] = None

    def step(self):
        """One tick of everything under way. True when there is something to tell."""
        before = json.dumps(self.told)
        for name, steps in list(self.at_work.items()):
            try:
                next(steps)
                continue
            except StopIteration:
                pass
            except Refused as no:
                self.told["need"], self.told["problem"] = no.need, None if no.need else str(no)
                if no.need and name in self.told["coming"]:
                    self.told["owed"].append(name)  # waits until the way is free
            except Exception as error:
                unreal.log_error(f"fab {name}: {error!r}")
                self.told["problem"] = str(error)
            if self.at_work.get(name) is steps:
                del self.at_work[name]
            self.told["coming"].pop(name, None)
            self.told["looking"], self.told["signing"] = "look" in self.at_work, "sign" in self.at_work
        return json.dumps(self.told) != before

    def look(self, words, more):
        self.told["looking"] = True
        yield
        if not more or words != self.words:
            self.found, self.cursor, self.words = [], None, words
        fresh = []
        while len(fresh) < 12:
            page = yield from ask("SearchFabListings", keywords=words or "metahuman clothing", assetFormats="metahuman", bFreeOnly=True, count=24, cursor=self.cursor or "")
            self.cursor = page.get("nextCursor")
            fresh += [card for card in map(self.card, page["results"]) if card and card["id"] not in {c["id"] for c in self.found + fresh}]
            if not self.cursor:
                break
        self.found += fresh
        write_json(self.found_file, {"words": words, "cards": self.found, "more": bool(self.cursor)})
        self.told["n"] += 1

    def card(self, listing):
        option = next((o for o in listing.get("installOptions", []) if o["assetFormat"] == "metahuman"), None)
        if not option or not listing.get("free") or listing.get("mature") or listing.get("category") in OTHERS:
            return None
        return {
            "id": listing["listingId"],
            "name": listing["title"],
            "by": listing["seller"],
            "page": listing.get("fabUrl"),
            "picture": listing.get("thumbnailUrl"),
            "stars": listing.get("rating"),
            "license": [each["name"] for each in listing.get("licenses", [])],
            "engine": option.get("engineVersion", ""),
        }

    def fetch(self, listing):
        self.told["coming"][listing] = 0.0
        self.told["owed"] = [other for other in self.told["owed"] if other != listing]
        yield
        card = self.cards().get(listing) or next((c for c in self.found if c["id"] == listing), None)
        if not card:
            raise Refused("Look for it again. The list has changed.")
        if not all(there(piece["item"]) for piece in card.get("pieces", [])) or not card.get("pieces"):
            while self.importing in self.at_work and self.importing != listing:
                yield
            self.importing = listing
            before = set(wardrobe())
            if os.path.exists(package(self.shelf, listing)):
                unpack(package(self.shelf, listing))
            else:
                yield from self.download(card, before)
            yield
            # Fetched before, for this game or another: its pieces have the names that they had then.
            names = {piece["item"] for piece in card.get("pieces", [])} or self.brought(listing, before)
            card = {**card, "pieces": [self.piece(name, asset, listing) for name, asset in sorted(wardrobe().items()) if name in names]}
            if not card["pieces"]:
                raise RuntimeError(f"There was nothing to wear in {card['name']}.")
            unreal.EditorAssetLibrary.save_directory(HOME, only_if_is_dirty=True, recursive=True)
            self.put(listing, card)
            self.importing = None
        self.told["came"] = {**self.told["came"], listing: [piece["item"] for piece in card["pieces"]]}
        self.told["need"] = None

    def download(self, card, before):
        started = time.time()
        order = {"listingId": card["id"], "assetFormat": "metahuman", "engineVersion": card["engine"], "title": card["name"]}
        answer = yield from ask("InstallFabListing", **order)
        if answer["status"] == "choose-file":
            # shortcut: the first of several files, let the person choose when somebody misses the others
            answer = yield from ask("InstallFabListing", **order, fileId=answer["files"][0]["fileId"])
        self.unsettled.add(card["id"])
        folder = folder_of(card["id"])
        while not self.brought(card["id"], before):
            if time.time() - started > LIMIT:
                raise TimeoutError(f"{card['name']} did not come. Try it again.")
            self.told["coming"][card["id"]] = round(folder_size(folder) / 1e6, 1)
            for _ in range(10):
                yield
        self.unsettled.discard(card["id"])
        for _ in range(20):
            yield
        packages = packages_in(folder)
        if packages:
            dest = package(self.shelf, card["id"])
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            pending = dest + ".new"
            try:
                shutil.copyfile(max(packages, key=os.path.getmtime), pending)
                os.replace(pending, dest)
            finally:
                if os.path.exists(pending):
                    os.remove(pending)

    def brought(self, listing, before):
        """What a package put into the wardrobe. It bears the package's name, also when an editor that closed too early left it there."""
        here = wardrobe()
        stems = {"wi_" + os.path.basename(file)[: -len(".mhpkg")].lower() for file in packages_in(folder_of(listing))}
        matched = {name for name in here if name.rsplit("/", 1)[-1].lower() in stems}
        if matched:
            return matched
        if self.unsettled - {listing} or (listing in self.unsettled and not stems):
            return set()
        return set(here) - before

    def piece(self, name, asset, listing):
        picture = f"{listing[:8]}-{asset.asset_name}.png"
        image = asset.get_asset().get_editor_property("thumbnail_image")
        if image:
            self.export(image, os.path.join(self.shelf, picture))
        known = next((p.get("knobs") for p in self.cards().get(listing, {}).get("pieces", []) if p["item"] == name), None)
        return {"item": name, "knobs": known, "name": str(asset.asset_name).removeprefix("WI_").replace("_", " "), "picture": picture if image else None}

    def sign(self):
        """The person signs in at Epic, in their own browser. Nothing of it is seen here."""
        self.told["signing"] = True
        yield
        yield from ask("FabSignIn")
        until = time.time() + 300
        while True:
            again = time.time() + 2
            while time.time() < again:
                yield
            try:
                yield from ask("SearchFabMyLibrary", count=1)
                break
            except Refused as no:
                if no.need != "sign-in" or time.time() > until:
                    raise
        self.told["need"] = None
        for listing in list(self.told["owed"]):
            self.begin(listing, self.fetch(listing))
