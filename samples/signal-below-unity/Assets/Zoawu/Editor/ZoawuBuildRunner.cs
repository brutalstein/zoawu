using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.SceneManagement;
using UnityEngine.Timeline;
using Zoawu.Game;

namespace Zoawu.Editor
{
    /// <summary>
    /// Headless Unity Editor steps that build a one-room game from its plan. The Zoawu pipeline
    /// runs them in order: BuildScene, AuthorIntro, PackageWindows.
    /// </summary>
    public static class ZoawuBuildRunner
    {
        private const string ScenePath = "Assets/Zoawu/Scenes/Room.unity";
        private const string BuildOutputPath = "Builds/Win64/Game.exe";

        private const string SequencePath = "Assets/Zoawu/Cinematics/Intro.playable";
        private const string StylePath = "Assets/Zoawu/style-bible.json";
        private const string PlanPath = "Assets/Zoawu/game-plan.json";
        private const string SoundFolder = "Assets/Zoawu/Audio";

        /// <summary>The room as the planner laid it out. Field names follow game-plan.json.</summary>
        [Serializable]
        private class Plan
        {
            public string title, intro, ending, door_asset, wall_asset, lamp_asset;
            public float time_limit_s, brightness, width, depth;
            public Spot spawn;
            public PlanObject[] objects;
            public Spot[] lamps;
            public Goal[] goals;
            public PlanStop[] stops;
            public Spot[] exit_route;
            public ScreenText text;
        }

        [Serializable]
        private class Spot
        {
            public float x, y, z, yaw;
            public Vector3 Position => new Vector3(x, y, z);
        }

        [Serializable]
        private class PlanObject : Spot
        {
            public string asset_id;
            public bool solid;
            public int goal;
        }

        [Serializable]
        private class PlanStop
        {
            public int @object;
            public Spot[] route;
        }

        private static Plan ReadPlan()
        {
            if (!File.Exists(PlanPath)) throw new InvalidOperationException($"{PlanPath} is missing.");
            return JsonUtility.FromJson<Plan>(File.ReadAllText(PlanPath));
        }

        /// <summary>Written by the pipeline's style bible step. The defaults apply when it is missing.</summary>
        [Serializable]
        private class StyleBible
        {
            public StyleColors colors = new StyleColors();
            public float lighting_kelvin = 7500f;
        }

        [Serializable]
        private class StyleColors
        {
            public string background = "#05070A";
            public string wall = "#66727A";
            public string accent = "#FFC27A";
            public string signal = "#26E673";
        }

        public static void BuildScene() => Run(nameof(BuildScene), () =>
        {
            CreateScene();
            VerifySceneInvariants();
        });

        public static void AuthorIntro() => Run(nameof(AuthorIntro), CreateIntroSequence);

        public static void PackageWindows() => Run(nameof(PackageWindows), () =>
        {
            EditorSceneManager.OpenScene(ScenePath);
            VerifySceneInvariants();
            if (GameObject.Find("IntroRig").GetComponent<PlayableDirector>().playableAsset == null)
            {
                throw new InvalidOperationException("The intro sequence is not in the scene.");
            }
            PackageWindowsPlayer();
        });

        private static void Run(string step, Action work)
        {
            try
            {
                work();
                Debug.Log($"[Zoawu] {step} completed.");
            }
            catch (Exception ex)
            {
                Debug.LogError($"[Zoawu] {step} failed: {ex}");
                EditorApplication.Exit(1);
            }
        }

        private static Color ParseColor(string hex)
        {
            if (!ColorUtility.TryParseHtmlString(hex, out Color color))
            {
                throw new InvalidOperationException($"'{hex}' in {StylePath} is not a color.");
            }
            return color;
        }

        private static Material CreateLitMaterial(string name, Color color, float smoothness)
        {
            bool urp = UnityEngine.Rendering.GraphicsSettings.currentRenderPipeline != null;
            Shader shader = Shader.Find(urp ? "Universal Render Pipeline/Lit" : "Standard");
            Material mat = new Material(shader) { name = name, color = color };
            mat.SetFloat(urp ? "_Smoothness" : "_Glossiness", smoothness);
            string matPath = $"Assets/Zoawu/Materials/{name}.mat";
            Directory.CreateDirectory(Path.GetDirectoryName(matPath) ?? "Assets/Zoawu/Materials");
            AssetDatabase.CreateAsset(mat, matPath);
            return mat;
        }

        private static void CreateScene()
        {
            Plan plan = ReadPlan();
            StyleBible style = File.Exists(StylePath)
                ? JsonUtility.FromJson<StyleBible>(File.ReadAllText(StylePath))
                : new StyleBible();
            Directory.CreateDirectory("Assets/Zoawu/Scenes");
            Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);

            PlayerSettings.companyName = "Zoawu";
            PlayerSettings.productName = plan.title;
            PlayerSettings.colorSpace = ColorSpace.Linear;
            RenderSettings.ambientMode = UnityEngine.Rendering.AmbientMode.Flat;
            RenderSettings.ambientLight = new Color(0.12f, 0.14f, 0.17f) * plan.brightness;

            Material floorMat = CreateLitMaterial("M_FloorConcrete", new Color(0.30f, 0.32f, 0.34f), 0.45f);
            Material wallMat = CreateLitMaterial("M_WallSlate", ParseColor(style.colors.wall) * 0.6f, 0.2f);

            // Room shell, 3.4 m high, centered on the origin
            float w = plan.width, d = plan.depth;
            CreateBlock("Room_Floor", new Vector3(0, -0.1f, 0), new Vector3(w, 0.2f, d), floorMat);
            CreateBlock("Room_Ceiling", new Vector3(0, 3.5f, 0), new Vector3(w, 0.2f, d), wallMat);
            CreateBlock("Room_Wall_South", new Vector3(0, 1.7f, -d / 2), new Vector3(w, 3.4f, 0.2f), wallMat);
            CreateBlock("Room_Wall_West", new Vector3(-w / 2, 1.7f, 0), new Vector3(0.2f, 3.4f, d), wallMat);
            CreateBlock("Room_Wall_East", new Vector3(w / 2, 1.7f, 0), new Vector3(0.2f, 3.4f, d), wallMat);
            // North wall with a central 1.4 m doorway
            float flank = (w - 1.4f) / 2;
            CreateBlock("Room_Wall_North_L", new Vector3(-0.7f - flank / 2, 1.7f, d / 2), new Vector3(flank, 3.4f, 0.2f), wallMat);
            CreateBlock("Room_Wall_North_R", new Vector3(0.7f + flank / 2, 1.7f, d / 2), new Vector3(flank, 3.4f, 0.2f), wallMat);
            CreateBlock("Room_Wall_North_Top", new Vector3(0, 2.9f, d / 2), new Vector3(1.4f, 1.0f, 0.2f), wallMat);

            // Exit chamber behind the door
            CreateBlock("Exit_Floor", new Vector3(0, -0.1f, d / 2 + 1.5f), new Vector3(3.0f, 0.2f, 3.0f), floorMat);

            // Panels clad the shell. They have no colliders; the blocks behind them do.
            for (float along = -d / 2 + 1f; along < d / 2; along += 2f)
            {
                PlaceProp(plan.wall_asset, "Panel_West", new Vector3(-w / 2 + 0.17f, 0f, along), 90f);
                PlaceProp(plan.wall_asset, "Panel_East", new Vector3(w / 2 - 0.17f, 0f, along), -90f);
            }
            for (float along = -w / 2 + 1f; along < w / 2; along += 2f)
            {
                PlaceProp(plan.wall_asset, "Panel_South", new Vector3(along, 0f, -d / 2 + 0.17f), 0f);
            }
            int perFlank = Mathf.Max(1, Mathf.RoundToInt(flank / 2f));
            for (int i = 0; i < perFlank * 2; i++)
            {
                float side = i < perFlank ? -1f : 1f;
                float panelWidth = flank / perFlank;
                GameObject panel = PlaceProp(plan.wall_asset, "Panel_North", new Vector3(side * (0.7f + panelWidth * (i % perFlank + 0.5f)), 0f, d / 2 - 0.17f), 180f);
                panel.transform.localScale = new Vector3(panelWidth / 2f, 1f, 1f);
            }

            // Lighting: one soft ceiling light with shadows plus a lamp in the accent color per fixture
            float reach = Mathf.Max(w, d);
            Light mainLight = CreateLight("Room_MainLight", new Vector3(0f, 3.1f, 0f), Mathf.CorrelatedColorTemperatureToRGB(style.lighting_kelvin), 1.5f * plan.brightness, reach * 1.25f);
            mainLight.shadows = LightShadows.Soft;
            Color lampColor = ParseColor(style.colors.accent);
            foreach (Spot lamp in plan.lamps) PlaceLamp(plan.lamp_asset, lamp, lampColor);

            // Rendered once at startup, so metals reflect the room instead of black.
            ReflectionProbe probe = new GameObject("Room_Reflections").AddComponent<ReflectionProbe>();
            probe.transform.position = new Vector3(0f, 1.6f, 0f);
            probe.size = new Vector3(w, 3.6f, d);
            probe.boxProjection = true;
            probe.mode = UnityEngine.Rendering.ReflectionProbeMode.Realtime;
            probe.refreshMode = UnityEngine.Rendering.ReflectionProbeRefreshMode.OnAwake;

            GameObject[] objects = new GameObject[plan.objects.Length];
            for (int i = 0; i < objects.Length; i++)
            {
                PlanObject o = plan.objects[i];
                objects[i] = PlaceProp(o.asset_id, $"{o.asset_id}_{i}", o.Position, o.yaw, o.solid);
            }
            // Each goal object carries a small light, so it can be found and shows when it is done.
            Stop[] stops = plan.stops.Select(stop =>
            {
                PlanObject o = plan.objects[stop.@object];
                GameObject target = objects[stop.@object];
                Bounds bounds = BoundsOf(target);
                Vector3 front = Quaternion.Euler(0f, plan.objects[stop.@object].yaw, 0f) * Vector3.forward;
                Vector3 at = new Vector3(bounds.center.x, Mathf.Max(bounds.max.y, 1.2f), bounds.center.z) + front * 0.6f;
                bool collect = plan.goals[o.goal].collect;
                Light marker = CreateLight($"Marker_{target.name}", at, collect ? lampColor : new Color(0.95f, 0.28f, 0.15f), 1.6f, 3f);
                marker.transform.SetParent(target.transform, true);
                // "power_terminal_01" is an asset made from the kit "power_terminal".
                string kit = o.asset_id.Substring(0, o.asset_id.LastIndexOf('_'));
                AudioClip sound = LoadSound(collect ? "pickup" : $"use_{kit}");
                return new Stop { target = target.transform, marker = marker, sound = sound, goal = o.goal, route = stop.route.Select(p => p.Position).ToArray() };
            }).ToArray();

            // Locked exit door. The front faces the player.
            GameObject door = PlaceProp(plan.door_asset, "ExitDoor", new Vector3(0f, 0f, d / 2), 180f, true);
            GameObject exitZone = new GameObject("ExitZone");
            exitZone.transform.position = new Vector3(0f, 1.0f, d / 2 + 1.4f);

            // First-person Player
            GameObject player = new GameObject("Player_FirstPerson");
            player.transform.position = new Vector3(plan.spawn.x, 1.05f, plan.spawn.z);
            CharacterController cc = player.AddComponent<CharacterController>();
            cc.height = 1.8f;
            cc.radius = 0.35f;
            FirstPersonController fpc = player.AddComponent<FirstPersonController>();

            GameObject camPivot = new GameObject("CameraPivot");
            camPivot.transform.SetParent(player.transform, false);
            camPivot.transform.localPosition = new Vector3(0f, 0.65f, 0f);
            Camera playerCam = camPivot.AddComponent<Camera>();
            playerCam.clearFlags = CameraClearFlags.SolidColor;
            playerCam.backgroundColor = ParseColor(style.colors.background);
            playerCam.nearClipPlane = 0.05f;
            playerCam.tag = "MainCamera";
            camPivot.AddComponent<AudioListener>();
            fpc.cameraPivot = camPivot.transform;

            // The intro timeline animates the camera inside this rig. AuthorIntro fills the director.
            GameObject introRig = new GameObject("IntroRig");
            introRig.AddComponent<Animator>();
            PlayableDirector director = introRig.AddComponent<PlayableDirector>();
            director.playOnAwake = false;
            GameObject cineCamGo = new GameObject("CinematicCamera_Intro");
            cineCamGo.transform.SetParent(introRig.transform, false);
            Camera cineCam = cineCamGo.AddComponent<Camera>();
            cineCam.clearFlags = CameraClearFlags.SolidColor;
            cineCam.backgroundColor = playerCam.backgroundColor;
            cineCam.enabled = false;

            RoomGame game = new GameObject("RoomGame").AddComponent<RoomGame>();
            game.player = fpc;
            game.gameplayCamera = playerCam;
            game.cinematicCamera = cineCam;
            game.introDirector = director;
            game.door = door.transform;
            game.exitZone = exitZone.transform;
            game.goals = plan.goals;
            game.stops = stops;
            game.exitRoute = plan.exit_route.Select(p => p.Position).ToArray();
            game.doneColor = ParseColor(style.colors.signal);
            game.title = plan.title;
            game.intro = plan.intro;
            game.ending = plan.ending;
            game.timeLimit = plan.time_limit_s;
            game.text = plan.text;
            game.ambience = AssetDatabase.LoadAssetAtPath<AudioClip>($"{SoundFolder}/ambience.wav");
            game.steps = Enumerable.Range(1, 4).Select(i => LoadSound($"step_{i}")).ToArray();
            game.goalDone = LoadSound("goal_done");
            game.unlocked = LoadSound("unlocked");
            game.locked = LoadSound("locked");
            game.doorOpen = LoadSound("door_open");
            game.endingSound = LoadSound("ending");
            game.timeUp = LoadSound("time_up");
            game.tick = LoadSound("tick");

            EditorSceneManager.SaveScene(scene, ScenePath);
            // So that File > Build Profiles > Build makes the game without this script.
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(ScenePath, true) };
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
            Debug.Log($"[Zoawu] Saved scene: {ScenePath}");
        }

        /// <summary>Two shots on one camera track: push in on the first goal, cut, then dolly to the door.</summary>
        private static void CreateIntroSequence()
        {
            Scene scene = EditorSceneManager.OpenScene(ScenePath);
            Plan plan = ReadPlan();
            RoomGame game = GameObject.Find("RoomGame").GetComponent<RoomGame>();
            Transform first = game.stops[0].target;
            Vector3 goal = BoundsOf(first.gameObject).center;
            // Out from the wall it stands at, and to the side that has more room.
            Vector3 front = new Vector3(-Mathf.Sign(goal.x), 0f, 0f);
            Vector3 side = new Vector3(0f, 0f, goal.z > 0f ? -1f : 1f);
            Vector3 door = game.door.position + Vector3.up * 1.0f;
            float back = -plan.depth / 2f;
            PlayableDirector director = GameObject.Find("IntroRig").GetComponent<PlayableDirector>();

            Directory.CreateDirectory(Path.GetDirectoryName(SequencePath) ?? "Assets/Zoawu/Cinematics");
            AssetDatabase.Refresh();
            AssetDatabase.DeleteAsset(SequencePath);
            TimelineAsset timeline = ScriptableObject.CreateInstance<TimelineAsset>();
            AssetDatabase.CreateAsset(timeline, SequencePath);
            AnimationTrack track = timeline.CreateTrack<AnimationTrack>(null, "Camera");
            AddShot(timeline, track, "Goal", 0f, 2.4f, goal + front * 2.2f + side * 1.5f + Vector3.up * 0.9f, goal + front * 1.4f + side * 0.8f + Vector3.up * 0.5f, goal);
            AddShot(timeline, track, "Door", 2.4f, 3.2f, new Vector3(-plan.width * 0.3f, 2.4f, back + 1.4f), new Vector3(0f, 1.75f, back + 1.8f), door);

            director.playableAsset = timeline;
            director.SetGenericBinding(track, director.GetComponent<Animator>());
            EditorUtility.SetDirty(timeline);
            EditorUtility.SetDirty(director);
            EditorSceneManager.MarkSceneDirty(scene);
            AssetDatabase.SaveAssets();
            EditorSceneManager.SaveScene(scene);
        }

        private static void AddShot(TimelineAsset timeline, AnimationTrack track, string name, float start, float length, Vector3 from, Vector3 to, Vector3 lookAt)
        {
            const string cameraPath = "CinematicCamera_Intro";
            AnimationClip motion = new AnimationClip { name = $"Shot_{name}" };
            Quaternion fromRot = Quaternion.LookRotation(lookAt - from);
            Quaternion toRot = Quaternion.LookRotation(lookAt - to);
            for (int axis = 0; axis < 3; axis++)
            {
                motion.SetCurve(cameraPath, typeof(Transform), "localPosition." + "xyz"[axis], AnimationCurve.EaseInOut(0f, from[axis], length, to[axis]));
            }
            for (int axis = 0; axis < 4; axis++)
            {
                motion.SetCurve(cameraPath, typeof(Transform), "localRotation." + "xyzw"[axis], AnimationCurve.EaseInOut(0f, fromRot[axis], length, toRot[axis]));
            }
            motion.EnsureQuaternionContinuity();
            AssetDatabase.AddObjectToAsset(motion, timeline);

            TimelineClip shot = track.CreateClip(motion);
            shot.displayName = name;
            shot.start = start;
            shot.duration = length;
        }

        private static GameObject CreateBlock(string name, Vector3 pos, Vector3 scale, Material mat)
        {
            GameObject go = GameObject.CreatePrimitive(PrimitiveType.Cube);
            go.name = name;
            go.transform.position = pos;
            go.transform.localScale = scale;
            MeshRenderer mr = go.GetComponent<MeshRenderer>();
            if (mr != null && mat != null) mr.sharedMaterial = mat;
            return go;
        }

        /// <summary>Forge props stand on their origin and face +Z after import.</summary>
        private static GameObject PlaceProp(string assetId, string name, Vector3 pos, float yaw, bool solid = false)
        {
            string assetPath = $"Assets/Imported/{assetId}.glb";
            GameObject model = AssetDatabase.LoadAssetAtPath<GameObject>(assetPath);
            if (model == null) throw new InvalidOperationException($"Prop did not import: {assetPath}");

            GameObject root = new GameObject(name);
            GameObject visual = (GameObject)PrefabUtility.InstantiatePrefab(model);
            visual.transform.SetParent(root.transform, false);
            if (solid)
            {
                Bounds bounds = BoundsOf(visual);
                BoxCollider box = root.AddComponent<BoxCollider>();
                box.center = bounds.center;
                box.size = bounds.size;
            }
            root.transform.SetPositionAndRotation(pos, Quaternion.Euler(0f, yaw, 0f));
            return root;
        }

        private static AudioClip LoadSound(string name)
        {
            string path = $"{SoundFolder}/{name}.wav";
            AudioClip clip = AssetDatabase.LoadAssetAtPath<AudioClip>(path);
            return clip != null ? clip : throw new InvalidOperationException($"Sound did not import: {path}");
        }

        private static Bounds BoundsOf(GameObject go)
        {
            Renderer[] parts = go.GetComponentsInChildren<Renderer>();
            if (parts.Length == 0) throw new InvalidOperationException($"'{go.name}' has no imported mesh.");
            Bounds bounds = parts[0].bounds;
            foreach (Renderer part in parts) bounds.Encapsulate(part.bounds);
            return bounds;
        }

        private static void PlaceLamp(string assetId, Spot spot, Color color)
        {
            GameObject lamp = PlaceProp(assetId, "Lamp", spot.Position, spot.yaw);
            CreateLight("Lamp_Glow", spot.Position + lamp.transform.forward * 0.35f + Vector3.up * 0.1f, color, 1.1f, 4.5f);
        }

        private static Light CreateLight(string name, Vector3 pos, Color color, float intensity, float range)
        {
            Light light = new GameObject(name).AddComponent<Light>();
            light.type = LightType.Point;
            light.color = color;
            light.intensity = intensity;
            light.range = range;
            light.renderMode = LightRenderMode.ForcePixel;
            light.transform.position = pos;
            return light;
        }

        private static void VerifySceneInvariants()
        {
            RoomGame game = GameObject.Find("RoomGame")?.GetComponent<RoomGame>();
            if (game == null || game.player == null || game.door == null || game.exitZone == null || game.introDirector == null)
            {
                throw new InvalidOperationException("The room is missing its player, door, exit or game logic.");
            }
            if (game.stops.Length == 0 || game.stops.Length != game.goals.Sum(g => g.count))
            {
                throw new InvalidOperationException("The room does not hold every goal in the plan.");
            }
            foreach (Transform t in game.stops.Select(s => s.target).Append(game.door)) BoundsOf(t.gameObject);
            Debug.Log($"[Zoawu] Verified '{game.title}': {game.stops.Length} goal objects, door and exit.");
        }

        private static void PackageWindowsPlayer()
        {
            Directory.CreateDirectory(Path.GetDirectoryName(BuildOutputPath) ?? "Builds/Win64");
            BuildPlayerOptions opts = new BuildPlayerOptions
            {
                scenes = new[] { ScenePath },
                locationPathName = BuildOutputPath,
                target = BuildTarget.StandaloneWindows64,
                options = BuildOptions.None
            };
            var report = BuildPipeline.BuildPlayer(opts);
            if (report.summary.result != UnityEditor.Build.Reporting.BuildResult.Succeeded)
            {
                throw new InvalidOperationException(
                    $"Unity BuildPlayer failed: {report.summary.result} ({report.summary.totalErrors} errors)"
                );
            }
            Debug.Log($"[Zoawu] Packaged Win64 build: {BuildOutputPath} ({report.summary.totalSize} bytes)");
        }
    }
}
