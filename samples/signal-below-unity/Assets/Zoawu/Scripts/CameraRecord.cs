using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace Zoawu.Game
{
    /// <summary>
    /// What the camera did in every frame and what the world looked like after a scene. The pipeline
    /// compares it with the scorecard; the game itself judges nothing.
    /// </summary>
    [Serializable]
    public sealed class CameraRecord
    {
        [Serializable]
        public sealed class Frame
        {
            public string take, phase;
            /// <summary>Seconds since the frame before, and the share of the picture that belongs to a scene.</summary>
            public float dt, share;
            public Vector3 at;
            public Quaternion turn;
            /// <summary>Mean brightness of the finished picture, and its mean difference to the one before, from 0 to 1. -1 when unknown.</summary>
            public float light = -1f, change = -1f;
        }

        [Serializable]
        public sealed class Thing
        {
            /// <summary>Its path. Things of the same name are told apart by their values, because Unity loads them in any order.</summary>
            public string name;
            public float[] values;
        }

        [Serializable]
        public sealed class World
        {
            public string take;
            public List<Thing> things = new List<Thing>();
        }

        private const int Width = 64, Height = 36;
        public List<Frame> frames = new List<Frame>();
        public List<World> worlds = new List<World>();
        [NonSerialized] private byte[] _before;

        /// <summary>Runs for as long as the room does.</summary>
        public IEnumerator Follow(CameraOperator view, string take, Func<string> phase)
        {
            WaitForEndOfFrame drawn = new WaitForEndOfFrame();
            _before = null;
            while (view != null)
            {
                yield return drawn;
                Frame frame = new Frame
                {
                    take = take, phase = phase(), dt = Time.unscaledDeltaTime, share = view.Share,
                    at = view.transform.position, turn = view.transform.rotation,
                };
                frames.Add(frame);
                RenderTexture full = RenderTexture.GetTemporary(Screen.width, Screen.height, 0);
                RenderTexture half = RenderTexture.GetTemporary(Width * 4, Height * 4, 0);
                RenderTexture small = RenderTexture.GetTemporary(Width, Height, 0);
                ScreenCapture.CaptureScreenshotIntoRenderTexture(full);
                Graphics.Blit(full, half);
                Graphics.Blit(half, small);
                AsyncGPUReadback.Request(small, 0, TextureFormat.RGBA32, result => Look(frame, result));
                RenderTexture.ReleaseTemporary(full);
                RenderTexture.ReleaseTemporary(half);
                RenderTexture.ReleaseTemporary(small);
            }
        }

        private void Look(Frame frame, AsyncGPUReadbackRequest result)
        {
            if (result.hasError) return;
            byte[] pixels = result.GetData<byte>().ToArray();
            long light = 0, change = 0;
            for (int i = 0; i < pixels.Length; i += 4)
            {
                for (int c = 0; c < 3; c++)
                {
                    light += pixels[i + c];
                    if (_before != null) change += Math.Abs(pixels[i + c] - _before[i + c]);
                }
            }
            float total = pixels.Length / 4 * 3 * 255f;
            frame.light = light / total;
            if (_before != null) frame.change = change / total;
            _before = pixels;
        }

        /// <summary>Everything in the room but the cameras: where it is, whether it is there, and what lights do.</summary>
        public void Remember(string take, float[] story)
        {
            World world = new World { take = take };
            world.things.Add(new Thing { name = "story", values = story });
            foreach (GameObject root in SceneManager.GetActiveScene().GetRootGameObjects())
            {
                if (root.GetComponent<Cinematic>() == null) Add(world, root.transform, "");
            }
            worlds.Add(world);
        }

        private static void Add(World world, Transform thing, string path)
        {
            // Unity adds one of its own for reflections.
            if (thing.GetComponent<Camera>() != null) return;
            path += $"/{thing.name}";
            Vector3 p = thing.position;
            Quaternion q = thing.rotation;
            List<float> values = new List<float> { thing.gameObject.activeInHierarchy ? 1f : 0f, p.x, p.y, p.z, q.x, q.y, q.z, q.w };
            if (thing.TryGetComponent(out Light light)) values.AddRange(new[] { light.intensity, light.color.r, light.color.g, light.color.b });
            world.things.Add(new Thing { name = path, values = values.ToArray() });
            foreach (Transform child in thing) Add(world, child, path);
        }

        public IEnumerator Save(string path)
        {
            AsyncGPUReadback.WaitAllRequests();
            File.WriteAllText(path, JsonUtility.ToJson(this));
            yield break;
        }
    }
}
