"""Offline regressions for building and saving places."""

import contextlib
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, patch

from unreal_sequences import read, unreal, world


def mesh(reach):
    low, high = SimpleNamespace(x=-reach, y=-reach, z=0), SimpleNamespace(x=reach, y=reach, z=reach)
    return SimpleNamespace(get_bounding_box=lambda: SimpleNamespace(min=low, max=high))


class WorldTests(unittest.TestCase):
    def setUp(self):
        stack = self.enterContext(contextlib.ExitStack())
        self.root = Path(stack.enter_context(TemporaryDirectory()))
        self.actors = []

        def spawn(*_):
            actor = Mock()
            self.actors.append(actor)
            return actor

        stage = SimpleNamespace(get_all_level_actors=lambda: [], spawn_actor_from_class=spawn, destroy_actor=self.actors.remove)
        stack.enter_context(patch.dict(unreal.subsystems, {unreal.EditorActorSubsystem: stage}))
        stack.enter_context(patch.object(world.World, "level", return_value="level"))
        stack.enter_context(patch.object(world.nature, "clear_growth"))
        stack.enter_context(patch.object(unreal.SystemLibrary, "is_valid", return_value=True, create=True))
        stack.enter_context(patch.object(unreal, "TargetPoint", object, create=True))
        self.place = world.World(self.root)

    def desk(self):
        work = world.Desk({"ZOAWU_RECIPE": str(self.root / "recipe.json"), "ZOAWU_OUT": str(self.root), "ZOAWU_WATCH": "1", "ZOAWU_DESK": str(self.root / "ask.json")})
        work.world = self.place
        work.world.sky = Mock()
        work.look = Mock()
        return work

    def test_growth_without_land_is_owed(self):
        list(self.place.build({"pieces": [{"id": "trees", "what": "grow", "on": "island"}]}))
        self.assertEqual(self.place.owed, {"trees"})

    def test_interrupted_piece_destroys_its_actors(self):
        keep = self.place.put(object, "unrelated")

        def make(piece):
            self.place.put(object, "root")
            self.place.parts[piece["id"]] = [self.place.put(object, "wall")]
            yield
            self.place.put(object, "roof")
            raise RuntimeError("roof failed")

        self.place.make_house = make
        piece = {"id": "hut", "what": "house"}
        for close in (True, False):
            with self.subTest(close=close):
                self.actors[:] = [keep]
                build = self.place.build({"pieces": [piece]})
                next(build)
                if close:
                    build.close()
                else:
                    with self.assertRaisesRegex(RuntimeError, "roof failed"):
                        next(build)
                self.assertEqual(self.actors, [keep])
                self.assertNotIn("hut", self.place.parts)
                self.assertNotIn("hut", self.place.actors)

    def test_new_recipe_discards_partial_piece(self):
        work = self.desk()
        Path(work.recipe_path).touch()

        def make(_):
            self.place.put(object, "root")
            yield

        self.place.make_house = make
        with patch.object(world.time, "time", side_effect=[0, 0, 1, 1]):
            build = work.build({"sky": {}, "pieces": [{"id": "hut", "what": "house"}]})
            next(build)
            list(build)
        self.assertEqual(self.actors, [])

    def test_growth_preloads_and_rolls_back(self):
        nature = world.nature
        piece = {"id": "trees", "kinds": [{"asset": "oak"}, {"asset": "pine"}]}
        foliage = Mock()
        assets = {"oak": mesh(100)}
        with (patch.object(unreal, "load_asset", side_effect=assets.get, create=True),
              patch.object(unreal, "InstancedFoliageActor", foliage, create=True),
              patch.object(unreal, "FoliageType_InstancedStaticMesh", unreal.Properties, create=True),
              patch.object(unreal, "FoliageType_InstancedStaticMeshFactory", object, create=True),
              patch.object(unreal, "ComponentMobility", SimpleNamespace(STATIC="static"), create=True),
              patch.object(unreal.EditorAssetLibrary, "save_loaded_asset", create=True),
              patch.object(nature, "scatter", return_value=[]), patch.object(world, "dense")):
            with self.subTest("missing second mesh"):
                list(nature.grow(self.place, world.HOME, piece, None, self.root))
                foliage.add_instances.assert_not_called()
            foliage.reset_mock()
            assets["pine"] = mesh(100)
            with self.subTest("closed after planting"):
                build = nature.grow(self.place, world.HOME, piece, None, self.root)
                next(build)
                level, sort, _ = foliage.add_instances.call_args.args
                foliage.reset_mock()
                build.close()
                foliage.remove_all_instances.assert_called_once_with(level, sort)

    def test_no_crown_reaches_into_a_house(self):
        nature, foliage = world.nature, Mock()
        land = SimpleNamespace(z=0, height=lambda x, y: 200)
        near, far, way = (400, 0, 0.5), (900, 0, 0.5), (0, 3000, 0.5)
        piece = {"id": "trees", "clear": [{"at": [0, 0], "size": [600, 600], "wall": True}, {"at": [0, 3400], "size": [600, 600]}]}
        point = lambda *a, **k: (a, k)  # noqa: E731
        for reach, stood in ((50, [near, far, way]), (500, [far, way])):
            with (self.subTest(reach=reach),
                  patch.object(unreal, "load_asset", return_value=mesh(reach), create=True),
                  patch.object(unreal, "InstancedFoliageActor", foliage, create=True),
                  patch.object(unreal, "FoliageType_InstancedStaticMesh", unreal.Properties, create=True),
                  patch.object(unreal, "FoliageType_InstancedStaticMeshFactory", object, create=True),
                  patch.object(unreal, "ComponentMobility", SimpleNamespace(STATIC="static"), create=True),
                  patch.object(unreal, "Vector", point, create=True), patch.object(unreal, "Rotator", point, create=True), patch.object(unreal, "Transform", point, create=True),
                  patch.object(unreal.EditorAssetLibrary, "save_loaded_asset", create=True),
                  patch.object(nature, "scatter", return_value=[near, far, way]), patch.object(world, "dense")):
                list(nature.grow(self.place, world.HOME, {**piece, "kinds": [{"asset": "oak", "size": [1, 1]}]}, land, self.root))
                spots = foliage.add_instances.call_args.args[2]
                self.assertEqual([spot[0][0][0][:2] for spot in spots], [p[:2] for p in stood])

    def test_house_finishes_without_door_wood_and_leaf_can_still_be_textured(self):
        house, assets, wood = world.house, {}, Mock()
        mesh = Mock()
        mesh.get_material.side_effect = lambda _: mesh.set_material.call_args.args[1] if mesh.set_material.called else None

        def make_leaf(_, path, __):
            assets[path] = mesh
            return mesh

        def house_root(piece, _):
            return self.place.put(object, piece["id"])

        def meshes(*_):
            yield
            return {}

        piece = {"id": "hut", "what": "house", "at": [0, 0, 0]}
        with (patch.object(unreal.EditorAssetLibrary, "does_asset_exist", side_effect=assets.__contains__),
              patch.object(unreal.EditorAssetLibrary, "save_loaded_asset", create=True) as save,
              patch.object(unreal, "load_asset", side_effect=assets.__getitem__, create=True),
              patch.object(house, "as_mesh", side_effect=make_leaf) as make,
              patch.object(house, "look", return_value=None) as look,
              patch.object(house, "meshes", side_effect=meshes),
              patch.object(self.place, "thing", side_effect=house_root), patch.object(self.place, "stand")):
            list(self.place.place(piece))
            with self.subTest("complete before wood"):
                self.assertFalse(self.place.owed)
            look.return_value = wood
            self.assertTrue(house.leaf(self.root, world.HOME))
            self.assertFalse(self.place.owed)
            make.assert_called_once()
            mesh.set_material.assert_called_once_with(0, wood)
            save.assert_called_once_with(mesh)

    def test_failed_save_stays_unsaved(self):
        work = self.desk()
        work.unsaved = True
        with patch.object(work.levels, "save_current_level", return_value=False, create=True):
            with self.assertRaisesRegex(RuntimeError, "save"):
                work.keep()
        self.assertTrue(work.unsaved)

    def test_leaving_play_saves_after_it_ends(self):
        work = self.desk()
        work.unsaved = True
        work.turn = lambda: iter(())
        work.wanted = lambda: False
        playing = [True]
        events = []

        def end_play():
            events.append("stop")

        def save():
            self.assertFalse(playing[0])
            events.append("save")
            return True

        with (patch.object(world, "enter", return_value=iter(())), patch.object(world, "see"),
              patch.object(work, "let_somebody_walk"),
              patch.object(work.levels, "is_in_play_in_editor", side_effect=lambda: playing[0]),
              patch.object(work.levels, "editor_request_end_play", side_effect=end_play, create=True),
              patch.object(work.levels, "save_current_level", side_effect=save, create=True)):
            steps = work.work()
            next(steps)
            self.assertEqual(events, ["stop"])
            playing[0] = False
            list(steps)
        self.assertEqual(events, ["stop", "save"])
        self.assertFalse(work.unsaved)

    def test_ways_are_saved_before_ready(self):
        work = self.desk()
        work.played = True
        work.lay_ways = Mock(return_value=iter(()))
        work.watch_hands = Mock()
        work.world.clashes = Mock(return_value=[])
        Path(work.asks).write_text('{"select": "bench"}', encoding="utf8")
        work.answer = Mock(return_value=iter(()))
        with (patch.object(work.levels, "save_current_level", side_effect=[False, True], create=True),
              patch.object(unreal, "log_error", create=True)):
            with self.assertRaisesRegex(RuntimeError, "save"):
                try:
                    list(work.build({"sky": {}, "pieces": []}))
                except RuntimeError:
                    work.failed()
                    raise
            self.assertEqual(read(self.root / "state.json")["status"], "failed")
            self.assertTrue(work.unsaved)
            work.quiet = 0
            list(work.turn())
        work.answer.assert_called_once_with({"select": "bench"})
        work.lay_ways.assert_called_once()
        self.assertFalse(work.unsaved)
        self.assertEqual(read(self.root / "state.json")["status"], "ready")
        self.assertTrue(read(self.root / "state.json")["ways"])

    def test_ways_wait_for_play_to_end(self):
        work = self.desk()
        work.played, work.playing = True, True
        work.lay_ways = Mock(return_value=iter(()))
        work.watch_hands = Mock()
        work.news = Mock(return_value=None)
        work.world.clashes = Mock(return_value=[])
        with (patch.object(work.levels, "is_in_play_in_editor", return_value=True) as playing,
              patch.object(work.levels, "save_current_level", return_value=True, create=True) as save):
            list(work.build({"sky": {}, "pieces": []}))
            self.assertNotEqual(read(self.root / "state.json")["status"], "ready")
            save.assert_not_called()
            playing.return_value = False
            list(work.turn())
            save.assert_called_once()
        self.assertTrue(read(self.root / "state.json")["ways"])

    def test_land_cache_includes_both_horizontal_coordinates(self):
        with (patch.object(unreal.EditorAssetLibrary, "does_asset_exist", return_value=True),
              patch.object(unreal, "load_asset", create=True) as load):
            for at in ([1, 2, 3], [2, 2, 3], [1, 3, 3], [1, 2, 4]):
                list(world.nature.land_mesh({"at": at}, "Land"))
            first, x, y, z = [call.args[0] for call in load.call_args_list]
        self.assertEqual(len({first, x, y}), 3)
        self.assertEqual(first, z)

    def test_missing_assets_are_retried_on_the_same_recipe(self):
        work = self.desk()
        piece = {"id": "bench", "what": "asset", "asset": "/Game/Bench", "at": [0, 0, 0]}
        with (patch.object(unreal, "StaticMesh", type("StaticMesh", (), {}), create=True),
              patch.object(unreal, "load_asset", return_value=None, create=True) as load,
              patch.object(unreal, "log_warning", create=True),
              patch.object(self.place, "thing", side_effect=lambda *_: self.place.put(object, "bench")),
              patch.object(self.place, "stand"), patch.object(self.place, "clashes", return_value=[])):
            list(work.build({"sky": {}, "pieces": [piece]}))
            state = read(self.root / "state.json")
            self.assertEqual(state["status"], "ready")
            self.assertEqual(state.get("missing"), ["bench"])
            self.assertEqual(state["owed"], ["bench"])
            self.assertEqual(self.actors, [])
            work.watch_hands = Mock()
            work.looking_for = 0
            list(work.turn())
            self.assertEqual(read(self.root / "state.json")["missing_retries"], 1)
            work.looking_for = 0
            load.return_value = unreal.StaticMesh()
            with patch.object(world, "dense"):
                list(work.turn())
            self.assertIn("bench", self.place.actors)
            self.assertEqual(read(self.root / "state.json")["missing"], [])
            list(work.build({"sky": {}, "pieces": []}))
            self.assertEqual(read(self.root / "state.json")["missing"], [])


if __name__ == "__main__":
    unittest.main()
