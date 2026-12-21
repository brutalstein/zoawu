using System;
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.SceneManagement;
using UnityEngine.Timeline;
using Zoawu.SignalBelow;

namespace Zoawu.Editor
{
    /// <summary>
    /// Headless Unity Editor steps for the Zoawu "Signal Below" vertical slice. The Zoawu pipeline
    /// runs them in order: BuildScene, AuthorIntro, PackageWindows.
    /// </summary>
    public static class ZoawuBuildRunner
    {
        private const string ScenePath = "Assets/Zoawu/Scenes/SignalBelow_Sector01.unity";
        private const string BuildOutputPath = "Builds/Win64/SignalBelow.exe";

        private const string SequencePath = "Assets/Zoawu/Cinematics/SEQ_Sector01_Intro.playable";
        private const string StylePath = "Assets/Zoawu/style-bible.json";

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
            public string wall = "#3D454D";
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
            StyleBible style = File.Exists(StylePath)
                ? JsonUtility.FromJson<StyleBible>(File.ReadAllText(StylePath))
                : new StyleBible();
            Directory.CreateDirectory("Assets/Zoawu/Scenes");
            Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);

            PlayerSettings.companyName = "Zoawu";
            PlayerSettings.productName = "Signal Below";
            PlayerSettings.colorSpace = ColorSpace.Linear;
            RenderSettings.ambientMode = UnityEngine.Rendering.AmbientMode.Flat;
            RenderSettings.ambientLight = new Color(0.12f, 0.14f, 0.17f);

            Material floorMat = CreateLitMaterial("M_FloorConcrete", new Color(0.30f, 0.32f, 0.34f), 0.45f);
            Material wallMat = CreateLitMaterial("M_WallSlate", ParseColor(style.colors.wall), 0.2f);

            // Room shell (8m x 8m x 3.4m)
            CreateBlock("Room_Floor", new Vector3(0, -0.1f, 0), new Vector3(8, 0.2f, 8), floorMat);
            CreateBlock("Room_Ceiling", new Vector3(0, 3.5f, 0), new Vector3(8, 0.2f, 8), wallMat);
            CreateBlock("Room_Wall_South", new Vector3(0, 1.7f, -4), new Vector3(8, 3.4f, 0.2f), wallMat);
            CreateBlock("Room_Wall_West", new Vector3(-4, 1.7f, 0), new Vector3(0.2f, 3.4f, 8), wallMat);
            CreateBlock("Room_Wall_East", new Vector3(4, 1.7f, 0), new Vector3(0.2f, 3.4f, 8), wallMat);
            // North wall with central 1.4m doorway
            CreateBlock("Room_Wall_North_L", new Vector3(-2.35f, 1.7f, 4), new Vector3(3.3f, 3.4f, 0.2f), wallMat);
            CreateBlock("Room_Wall_North_R", new Vector3(2.35f, 1.7f, 4), new Vector3(3.3f, 3.4f, 0.2f), wallMat);
            CreateBlock("Room_Wall_North_Top", new Vector3(0, 2.9f, 4), new Vector3(1.4f, 1.0f, 0.2f), wallMat);

            // Exit chamber behind door
            CreateBlock("Exit_Floor", new Vector3(0, -0.1f, 5.5f), new Vector3(3.0f, 0.2f, 3.0f), floorMat);

            // Panels clad the shell. They have no colliders; the blocks behind them do.
            for (int i = 0; i < 4; i++)
            {
                float along = -3f + i * 2f;
                PlaceProp("wall_panel_01", $"Panel_W{i}", new Vector3(-3.83f, 0f, along), 90f);
                PlaceProp("wall_panel_01", $"Panel_E{i}", new Vector3(3.83f, 0f, along), -90f);
                PlaceProp("wall_panel_01", $"Panel_S{i}", new Vector3(along, 0f, -3.83f), 0f);
            }
            for (int side = -1; side <= 1; side += 2)
            {
                for (int i = 0; i < 2; i++)
                {
                    GameObject panel = PlaceProp("wall_panel_01", $"Panel_N{side}_{i}", new Vector3(side * (1.525f + i * 1.65f), 0f, 3.83f), 180f);
                    panel.transform.localScale = new Vector3(0.825f, 1f, 1f);
                }
            }

            // Lighting: one soft ceiling light with shadows plus a warm lamp per bulkhead fixture
            Light mainLight = CreateLight("Sector01_MainLight", new Vector3(0f, 3.1f, 0f), Mathf.CorrelatedColorTemperatureToRGB(style.lighting_kelvin), 1.5f, 10f);
            mainLight.shadows = LightShadows.Soft;
            Color lampColor = ParseColor(style.colors.accent);
            PlaceLamp("Lamp_DoorLeft", new Vector3(-1.3f, 2.2f, 3.66f), 180f, lampColor);
            PlaceLamp("Lamp_DoorRight", new Vector3(1.3f, 2.2f, 3.66f), 180f, lampColor);
            PlaceLamp("Lamp_West", new Vector3(-3.66f, 2.4f, 0.8f), 90f, lampColor);
            PlaceLamp("Lamp_East", new Vector3(3.66f, 2.4f, 0.5f), -90f, lampColor);

            // Rendered once at startup, so metals reflect the room instead of black.
            ReflectionProbe probe = new GameObject("Sector01_Reflections").AddComponent<ReflectionProbe>();
            probe.transform.position = new Vector3(0f, 1.6f, 0f);
            probe.size = new Vector3(8f, 3.6f, 8f);
            probe.boxProjection = true;
            probe.mode = UnityEngine.Rendering.ReflectionProbeMode.Realtime;
            probe.refreshMode = UnityEngine.Rendering.ReflectionProbeRefreshMode.OnAwake;

            // Power terminal + status indicator light
            GameObject terminal = PlaceProp("power_terminal_01", "PowerTerminal_01", new Vector3(-3.45f, 0f, 0.8f), 90f, true);
            Light indLight = CreateLight("PowerIndicatorLight", new Vector3(-2.7f, 1.5f, 0.8f), new Color(0.95f, 0.28f, 0.15f), 1.6f, 3f);
            indLight.transform.SetParent(terminal.transform, true);

            // Keycard on a supply crate
            PlaceProp("supply_crate_01", "SupplyCrate_01", new Vector3(3.2f, 0f, 0.5f), -90f, true);
            GameObject keycard = PlaceProp("keycard_access_01", "KeycardAccess_01", new Vector3(3.1f, 0.72f, 0.5f), -70f);

            // Set dressing
            PlaceProp("fuel_barrel_01", "FuelBarrel_01", new Vector3(3.3f, 0f, 2.6f), 20f, true);
            PlaceProp("fuel_barrel_01", "FuelBarrel_02", new Vector3(2.6f, 0f, 3.2f), 140f, true);
            PlaceProp("supply_crate_01", "SupplyCrate_02", new Vector3(-3.1f, 0f, 3.1f), 100f, true);
            PlaceProp("valve_pipe_01", "ValvePipe_01", new Vector3(-3.5f, 0.5f, -1.6f), 90f);

            // Locked security door. The front faces the player.
            GameObject door = PlaceProp("door_security_01", "SecurityDoor_01", new Vector3(0f, 0f, 4.0f), 180f, true);

            // Exit Zone marker
            GameObject exitZone = new GameObject("ExitZone_01");
            exitZone.transform.position = new Vector3(0f, 1.0f, 5.4f);

            // First-person Player
            GameObject player = new GameObject("Player_FirstPerson");
            player.transform.position = new Vector3(0f, 1.05f, -2.5f);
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

            // Game Manager wiring
            GameObject gmGo = new GameObject("SignalBelow_GameManager");
            SignalBelowGameManager gm = gmGo.AddComponent<SignalBelowGameManager>();
            gm.playerController = fpc;
            gm.gameplayCamera = playerCam;
            gm.cinematicCamera = cineCam;
            gm.powerTerminal = terminal.transform;
            gm.powerIndicatorLight = indLight;
            gm.keycardObject = keycard;
            gm.securityDoor = door.transform;
            gm.exitZone = exitZone.transform;
            gm.introDirector = director;
            gm.powerOnColor = ParseColor(style.colors.signal);

            EditorSceneManager.SaveScene(scene, ScenePath);
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
            Debug.Log($"[Zoawu] Saved scene: {ScenePath}");
        }

        /// <summary>Two shots on one camera track: push in on the terminal, cut, then dolly to the door.</summary>
        private static void CreateIntroSequence()
        {
            Scene scene = EditorSceneManager.OpenScene(ScenePath);
            Vector3 terminal = GameObject.Find("PowerTerminal_01").transform.position + Vector3.up * 1.1f;
            Vector3 door = GameObject.Find("SecurityDoor_01").transform.position + Vector3.up * 1.0f;
            PlayableDirector director = GameObject.Find("IntroRig").GetComponent<PlayableDirector>();

            Directory.CreateDirectory(Path.GetDirectoryName(SequencePath) ?? "Assets/Zoawu/Cinematics");
            AssetDatabase.Refresh();
            AssetDatabase.DeleteAsset(SequencePath);
            TimelineAsset timeline = ScriptableObject.CreateInstance<TimelineAsset>();
            AssetDatabase.CreateAsset(timeline, SequencePath);
            AnimationTrack track = timeline.CreateTrack<AnimationTrack>(null, "Camera");
            AddShot(timeline, track, "Terminal", 0f, 2.4f, terminal + new Vector3(2.2f, 0.7f, -1.5f), terminal + new Vector3(1.4f, 0.35f, -0.8f), terminal);
            AddShot(timeline, track, "Door", 2.4f, 3.2f, new Vector3(-2.4f, 2.4f, -2.6f), new Vector3(0f, 1.75f, -2.2f), door);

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
                Bounds bounds = new Bounds();
                foreach (Renderer part in visual.GetComponentsInChildren<Renderer>())
                {
                    if (bounds.size == Vector3.zero) bounds = part.bounds;
                    else bounds.Encapsulate(part.bounds);
                }
                BoxCollider box = root.AddComponent<BoxCollider>();
                box.center = bounds.center;
                box.size = bounds.size;
            }
            root.transform.SetPositionAndRotation(pos, Quaternion.Euler(0f, yaw, 0f));
            return root;
        }

        private static void PlaceLamp(string name, Vector3 pos, float yaw, Color color)
        {
            GameObject lamp = PlaceProp("bulkhead_light_01", name, pos, yaw);
            CreateLight($"{name}_Glow", pos + lamp.transform.forward * 0.35f + Vector3.up * 0.1f, color, 1.1f, 4.5f);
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
            string[] required =
            {
                "Player_FirstPerson",
                "SignalBelow_GameManager",
                "PowerTerminal_01",
                "KeycardAccess_01",
                "SecurityDoor_01",
                "CinematicCamera_Intro",
                "ExitZone_01"
            };
            foreach (string name in required)
            {
                if (GameObject.Find(name) == null)
                {
                    throw new InvalidOperationException($"Missing required scene invariant object: {name}");
                }
            }
            foreach (string name in new[] { "PowerTerminal_01", "KeycardAccess_01", "SecurityDoor_01" })
            {
                if (GameObject.Find(name).GetComponentInChildren<MeshFilter>()?.sharedMesh == null)
                {
                    throw new InvalidOperationException($"'{name}' has no imported mesh.");
                }
            }
            Debug.Log($"[Zoawu] Verified {required.Length}/{required.Length} Signal Below scene invariants.");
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
