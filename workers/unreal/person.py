"""A MetaHuman, part by part: what the recipe of a person (contract CastRecipe) says, done with the engine's own editor.

Names inside a part are the engine's own property names, so whatever the engine can change, the recipe can change,
without new code here.
"""

import json
import math
import os
import time

import unreal

import fab
from desk import apply, find

HOME = "/Game/Zoawu/Cast"
FITTING = {f"{how}SkinWeights" for how in ("Prune", "Relax", "Hammer", "Clamp", "Normalize")} | {"ResizeUVs", "CustomRegionResizing"}  # how the engine fits cloth to a body, not how it looks
GARMENTS = ["Outfits", "SkeletalMesh"]  # where clothes go. Several pieces go on the first
MAPS = [f"{part}_{kind}" for part in ("face", "body") for kind in ("albedo", "normal", "cavity")] + ["face_animated_maps", "body_masks"]


class Person:
    WHOLE = 0.1  # cm between the neck of body and face that count as one

    def __init__(self, name, shelf):
        self.maker = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
        path = f"{HOME}/{name}"
        self.asset = unreal.load_asset(path) if unreal.EditorAssetLibrary.does_asset_exist(path) else None
        self.known = bool(self.asset)
        if not self.known:
            self.asset = unreal.AssetToolsHelpers.get_asset_tools().create_asset(
                asset_name=name, package_path=HOME, asset_class=unreal.MetaHumanCharacter, factory=unreal.new_object(type=unreal.MetaHumanCharacterFactoryNew)
            )
        # Before it is opened for work: whoever is new would keep the engine's coloured chart in place of a skin.
        self.asset.set_editor_property("preview_material_type", unreal.MetaHumanCharacterSkinPreviewMaterial.EDITABLE)
        if not self.maker.try_add_object_to_edit(self.asset):
            raise RuntimeError(f"{name} cannot be edited")
        self.plain = list(self.maker.get_face_model_coefficients(self.asset))
        self.worn = {}
        self.closet, self.dressed, self.sewn = {}, [], {}  # piece -> its place and key, what is on, piece -> its colours as they came
        self.restless = False
        self.fine = None  # since when the skin has its full maps
        self.actor = None
        self.rigged = self.known  # to take a rig off takes half a minute, so only when there may be one
        self.presets = os.path.join(shelf, "faces.json")  # the numbers of the library's faces: to open one takes seconds
        self.stale = self.known  # a person from the disk, or back from the rig service, has the body of before

    def stand(self):
        if self.actor:
            unreal.get_editor_subsystem(unreal.EditorActorSubsystem).destroy_actor(self.actor)
        self.restless = False
        if self.stale:
            self.maker.commit_body_state(self.asset)
            self.stale = False
        self.actor = self.maker.spawn_meta_human_actor(self.asset, True)
        self.actor.set_actor_label("person")

    def leave(self):
        """The editor may go on in another room: nothing of this person stays open there."""
        if self.actor:
            unreal.get_editor_subsystem(unreal.EditorActorSubsystem).destroy_actor(self.actor)
            self.actor = None
        self.maker.remove_object_to_edit(self.asset)

    def hair_moves(self, on):
        """Whoever stands still wears the hair as it was cut. Let loose at a person who only just appeared, long hair falls through them."""
        for hair in self.actor.get_components_by_class(unreal.GroomComponent):
            settings = hair.get_editor_property("simulation_settings")
            solver = settings.get_editor_property("solver_settings")
            if settings.get_editor_property("override_settings") and solver.get_editor_property("enable_simulation") == on:
                continue
            solver.set_editor_property("enable_simulation", on)
            settings.set_editor_property("solver_settings", solver)
            settings.set_editor_property("override_settings", True)
            hair.set_editor_property("simulation_settings", settings)

    def loose_hair(self):
        """Hair that does not know the head it is on: the first of a session is sometimes put on before its files are read."""
        return [h.get_name() for h in self.actor.get_components_by_class(unreal.GroomComponent) if h.get_editor_property("groom_asset") and not h.get_editor_property("binding_asset")]

    def part(self, name):
        return next(c for c in self.actor.get_components_by_class(unreal.SkeletalMeshComponent) if c.get_name() == name)

    def torn(self):
        """cm between the neck of the body and the neck of the face, which are two things that must move as one."""
        world = unreal.RelativeTransformSpace.RTS_WORLD
        body, face = (self.part(name).get_socket_transform("neck_01", world).translation for name in ("Body", "Face"))
        return (body - face).length()

    def mend(self):
        """The face hangs on the body by a graph of its own, that runs after its clip. Where one clip follows another, the
        timeline can leave that graph without the body, and the face then stands still beside the neck until the next clip.
        A fresh graph finds the body again. True when it was needed: whole a tick later."""
        if not self.rigged or self.torn() < self.WHOLE:
            return False
        for off in (True, False):
            self.part("Face").set_editor_property("disable_post_process_blueprint", off)
        return True

    def landmarks(self):
        return [(v.x, v.y, v.z) for v in self.maker.get_face_landmarks(self.asset)]

    def measures(self):
        return {str(c.name).lower().replace(" ", "_"): round(c.target_measurement, 2) for c in self.maker.get_body_constraints(self.asset)}

    def unrig(self):
        """A rig keeps the head as it was when it was made. Whoever is reshaped, body or face, loses it first."""
        if self.rigged:
            self.maker.remove_face_rig(self.asset)
            self.rigged = False

    def body(self, data):
        self.unrig()
        limits = list(self.maker.get_body_constraints(self.asset))  # a list: the engine's array hands out copies
        known = {str(c.name).lower().replace(" ", "_"): c for c in limits}
        for c in limits:
            c.is_active = False
        for name, size in data.items():
            if name not in known:
                raise KeyError(f"body has no measure {name}; it has {sorted(known)}")
            known[name].is_active = True
            known[name].target_measurement = size
        self.maker.set_body_constraints(self.asset, limits)
        self.maker.commit_body_state(self.asset)
        self.stale = False
        got = self.measures()
        missed = [f"{name} {size} became {got[name]}" for name, size in data.items() if abs(got[name] - size) > 0.02 * max(abs(size), 10)]
        if missed:
            unreal.log_warning(f"body: {', '.join(missed)}")

    def face(self, data):
        """A mix of known faces, then hands on the clay. Always from the same start, so a change never piles up."""
        mix = data.get("mix", {})
        total = sum(mix.values()) or 1.0
        shape = [0.0] * len(self.plain) if mix else list(self.plain)
        for name, share in mix.items():
            for i, c in enumerate(self.preset(name)):
                shape[i] += c * share / total
        self.unrig()
        self.maker.set_face_model_coefficients(self.asset, shape)
        points = self.landmarks()
        moves = {}
        for touch in data.get("sculpt", []):
            for i, weight in reach(points, touch):
                old = moves.get(i, (0.0, 0.0, 0.0))
                moves[i] = tuple(o + d * weight for o, d in zip(old, touch["move"]))
        if moves:
            self.maker.translate_face_landmarks(self.asset, list(moves), [unreal.Vector(*d) for d in moves.values()])
        if "settings" in data:
            settings = self.asset.face_evaluation_settings
            apply(settings, data["settings"])
            self.asset.set_editor_property("face_evaluation_settings", settings)
        self.maker.commit_face_state(self.asset)

    def numbers(self):
        if not os.path.exists(self.presets):
            return {}
        with open(self.presets, encoding="utf-8") as f:
            return json.load(f)

    def preset(self, name):
        known = self.numbers()
        if len(known.get(name, [])) != len(self.plain):  # a new face, or a new engine with another model of a face
            other = find(name)
            if not self.maker.try_add_object_to_edit(other):
                raise RuntimeError(f"preset {name} cannot be read")
            try:
                known[name] = list(self.maker.get_face_model_coefficients(other))
            finally:
                self.maker.remove_object_to_edit(other)
            with open(self.presets + ".new", "w", encoding="utf-8") as f:
                json.dump(known, f)
            os.replace(self.presets + ".new", self.presets)
        return known[name]

    def skin(self, data):
        settings = unreal.MetaHumanCharacterSkinSettings()
        apply(settings, data)
        self.maker.commit_skin_settings(self.asset, settings)

    def eyes(self, data):
        settings = unreal.MetaHumanCharacterEyesSettings()
        for side in ("eye_left", "eye_right"):
            apply(settings.get_editor_property(side), data.get("both", {}))
            apply(settings.get_editor_property(side), data.get(side, {}))
        self.maker.commit_eyes_settings(self.asset, settings)

    def makeup(self, data):
        settings = unreal.MetaHumanCharacterMakeupSettings()
        apply(settings, data)
        self.maker.commit_makeup_settings(self.asset, settings)

    def head(self, data):
        settings = unreal.MetaHumanCharacterHeadModelSettings()
        apply(settings, data)
        self.maker.commit_head_model_settings(self.asset, settings)

    def wear(self, data):
        """Hair, beard, brows, clothes: slot -> {item, set}."""
        shelf = self.maker.get_preview_collection(self.asset)
        chosen = shelf.default_instance
        for slot in set(self.worn) - set(data):
            chosen.set_single_slot_selection(slot, unreal.MetaHumanPaletteItemKey())
            del self.worn[slot]
        for slot, piece in data.items():
            if self.worn.get(slot, (None,))[0] == piece["item"]:
                continue
            key = shelf.try_add_item_from_wardrobe_item(slot, find(piece["item"]))
            if key is None:
                raise RuntimeError(f"{piece['item']} does not go on {slot}")
            chosen.set_single_slot_selection(slot, key)
            self.worn[slot] = (piece["item"], key)
            self.restless = True
        self.maker.on_edit_preview_collection(self.asset)
        self.maker.assemble_for_preview(self.asset)
        for slot, piece in data.items():
            knobs = {str(k.name): k for k in chosen.get_instance_parameters(item_path=unreal.MetaHumanPaletteItemPath(item_key=self.worn[slot][1]))}
            for name, value in piece.get("set", {}).items():
                if name not in knobs:
                    raise KeyError(f"{piece['item']} has no {name}; it has {sorted(knobs)}")
                turn(knobs[name], value)

    def clothes(self, data):
        """What they have on, one piece over the other. A piece that is not in this game yet is left out."""
        shelf = self.maker.get_preview_collection(self.asset)
        chosen = shelf.default_instance
        here = [piece for piece in data if fab.there(piece["item"])]
        if [piece["item"] for piece in here] != self.dressed:
            for slot in GARMENTS:
                chosen.set_single_slot_selection(slot, unreal.MetaHumanPaletteItemKey())
            for piece in here:
                slot, key = self.hung(shelf, piece["item"])
                if not chosen.try_add_slot_selection(unreal.MetaHumanPipelineSlotSelection(slot, key)):
                    raise RuntimeError(f"{piece['item']} does not go over the rest")
            self.maker.on_edit_preview_collection(self.asset)
            self.maker.assemble_for_preview(self.asset)
            self.dressed = [piece["item"] for piece in here]
        for piece in here:
            knobs = {str(k.name): k for k in chosen.get_instance_parameters(item_path=unreal.MetaHumanPaletteItemPath(item_key=self.closet[piece["item"]][1]))}
            if piece["item"] not in self.sewn:
                self.sewn[piece["item"]] = {name: worth_of(knob) for name, knob in knobs.items() if worth_of(knob) is not None}
            plain = self.sewn[piece["item"]]
            wanted = {**plain, **{name: value for name, value in piece.get("set", {}).items() if name in plain}}
            for name, value in wanted.items():
                if worth_of(knobs[name]) != value:
                    turn(knobs[name], value)

    def hung(self, shelf, item):
        """The piece in the wardrobe of this person, and where it goes: the engine says no to every other place."""
        if item not in self.closet:
            asset = find(item)
            for slot in GARMENTS:
                key = shelf.try_add_item_from_wardrobe_item(slot, asset)
                if key is not None:
                    self.closet[item] = (slot, key)
                    break
            else:
                raise RuntimeError(f"{item} is nothing to wear")
        return self.closet[item]

    def rig(self, data):
        """Epic's service gives the face its joints and shapes, while the editor goes on. The first request asks for a sign-in in the browser."""
        kind = getattr(unreal.MetaHumanRigType, data["type"].upper())
        self.unrig()
        self.maker.request_auto_rigging(self.asset, unreal.MetaHumanCharacterAutoRiggingRequestParams(blocking=False, report_progress=False, rig_type=kind))
        self.rigged = self.stale = True

    def textures(self, data):
        """Epic's service gives the skin its maps in full resolution. Needs the sign-in of the rig."""
        settings = self.asset.skin_settings
        wanted = settings.desired_texture_sources_resolutions
        for name in MAPS:
            wanted.set_editor_property(name, getattr(unreal.RequestTextureResolution, data["size"].upper()))
        settings.desired_texture_sources_resolutions = wanted
        self.maker.commit_skin_settings(self.asset, settings)
        self.fine = None
        self.maker.request_texture_sources(self.asset, unreal.MetaHumanCharacterTextureRequestParams(blocking=False, report_progress=False))

    def has(self, part):
        """Is it there? The service does not say when it is done, nor that it failed."""
        if part == "rig":  # the engine says so only of somebody whose skin is there too
            return self.maker.can_build_meta_human(self.asset, False)
        if not self.asset.get_editor_property("has_high_resolution_textures"):
            self.fine = None
            return False
        # shortcut: face and body come apart, and the engine tells only of the first; some seconds later both are there.
        self.fine = self.fine or time.time()
        return time.time() - self.fine > 4

    def save(self):
        unreal.EditorAssetLibrary.save_loaded_asset(self.asset)


def worth_of(knob):
    """What a knob of a piece of clothing stands at. None: it is no knob for a hand, such as a texture."""
    kind = str(knob.type).upper()
    if "BOOL" in kind:
        return None if str(knob.name) in FITTING else knob.get_bool()
    if "FLOAT" in kind:
        return round(knob.get_float(), 4)
    if "COLOR" in kind:
        return [round(n, 4) for n in knob.get_color().to_tuple()]
    return None


def turn(knob, value):
    if isinstance(value, bool):
        knob.set_bool(value=value)
    elif isinstance(value, (int, float)):
        knob.set_float(value=float(value))
    else:
        knob.set_color(value=unreal.LinearColor(*value))


def reach(points, touch):
    """The landmarks near a touch, and how much each follows it. `at` is a landmark's number or a place."""
    at = touch["at"]
    centre = points[at] if isinstance(at, int) else at
    radius = touch.get("radius", 0.0)
    for i, p in enumerate(points):
        d = math.dist(p, centre)
        if d < 1e-4 or d < radius:
            yield i, 1.0 if radius == 0 else 0.5 + 0.5 * math.cos(math.pi * d / radius)
