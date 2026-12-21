using System;
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;
using Zoawu.SignalBelow;

namespace Zoawu.Editor
{
    /// <summary>
    /// Deterministic headless Unity Editor builder for the Zoawu "Signal Below" vertical slice.
    /// Builds the playable 3D scene, validates invariants, and packages Win64 SignalBelow.exe.
    /// </summary>
    public static class ZoawuBuildRunner
    {
        private const string ScenePath = "Assets/Zoawu/Scenes/SignalBelow_Sector01.unity";
        private const string BuildOutputPath = "Builds/Win64/SignalBelow.exe";

        public static void BuildSignalBelowWindows()
        {
            try
            {
                Debug.Log("[Zoawu] Building Signal Below Sector 01 scene...");
                BuildScene();
                VerifySceneInvariants();
                PackageWindowsPlayer();
                Debug.Log("[Zoawu] Signal Below scene + Win64 package completed cleanly.");
            }
            catch (Exception ex)
            {
                Debug.LogError($"[Zoawu] BuildSignalBelowWindows failed: {ex}");
                EditorApplication.Exit(1);
            }
        }

        private static Material CreateLitMaterial(string name, Color color)
        {
            Shader shader = Shader.Find("Universal Render Pipeline/Lit") ?? Shader.Find("Standard");
            Material mat = new Material(shader) { name = name, color = color };
            string matPath = $"Assets/Zoawu/Imported/{name}.mat";
            Directory.CreateDirectory(Path.GetDirectoryName(matPath) ?? "Assets/Zoawu/Imported");
            AssetDatabase.CreateAsset(mat, matPath);
            return mat;
        }

        private static void BuildScene()
        {
            Directory.CreateDirectory("Assets/Zoawu/Scenes");
            Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);

            Material floorMat = CreateLitMaterial("M_FloorConcrete", new Color(0.16f, 0.18f, 0.21f));
            Material wallMat = CreateLitMaterial("M_WallSlate", new Color(0.22f, 0.25f, 0.30f));
            Material doorMat = CreateLitMaterial("M_DoorSteel", new Color(0.28f, 0.34f, 0.40f));
            Material terminalMat = CreateLitMaterial("M_TerminalBody", new Color(0.11f, 0.13f, 0.16f));
            Material keycardMat = CreateLitMaterial("M_KeycardAmber", new Color(0.95f, 0.62f, 0.12f));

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

            // Overhead lighting
            GameObject mainLightGo = new GameObject("Sector01_MainLight");
            Light mainLight = mainLightGo.AddComponent<Light>();
            mainLight.type = LightType.Point;
            mainLight.color = new Color(0.84f, 0.91f, 1.0f);
            mainLight.intensity = 2.4f;
            mainLight.range = 14f;
            mainLightGo.transform.position = new Vector3(0f, 3.0f, 0f);

            // Power terminal + status indicator light
            GameObject terminal = CreateBlock("PowerTerminal_01", new Vector3(-2.6f, 0.75f, 0.8f), new Vector3(0.8f, 1.5f, 0.5f), terminalMat);
            GameObject indLightGo = new GameObject("PowerIndicatorLight");
            indLightGo.transform.SetParent(terminal.transform, false);
            indLightGo.transform.localPosition = new Vector3(0f, 0.9f, -0.4f);
            Light indLight = indLightGo.AddComponent<Light>();
            indLight.type = LightType.Point;
            indLight.color = new Color(0.95f, 0.28f, 0.15f);
            indLight.intensity = 1.8f;
            indLight.range = 4.5f;

            // Desk + Access Keycard
            CreateBlock("Workbench_01", new Vector3(2.5f, 0.45f, 0.5f), new Vector3(1.2f, 0.9f, 0.7f), wallMat);
            GameObject keycard = CreateBlock("KeycardAccess_01", new Vector3(2.5f, 0.94f, 0.5f), new Vector3(0.24f, 0.04f, 0.16f), keycardMat);

            // Locked Security Door (matches Blender door_security_01 dimensions)
            GameObject door = CreateBlock("SecurityDoor_01", new Vector3(0f, 1.15f, 4.0f), new Vector3(1.35f, 2.3f, 0.18f), doorMat);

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
            playerCam.tag = "MainCamera";
            camPivot.AddComponent<AudioListener>();
            fpc.cameraPivot = camPivot.transform;

            // Dedicated Cinematic Sequence Camera (shares exact scene/actor IDs)
            GameObject cineCamGo = new GameObject("CinematicCamera_Intro");
            Camera cineCam = cineCamGo.AddComponent<Camera>();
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

            EditorSceneManager.SaveScene(scene, ScenePath);
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
            Debug.Log($"[Zoawu] Saved scene: {ScenePath}");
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
