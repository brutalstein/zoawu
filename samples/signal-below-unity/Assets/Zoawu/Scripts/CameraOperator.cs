using UnityEngine;

namespace Zoawu.Game
{
    /// <summary>
    /// The only camera of the game. It sits in the player's eyes, follows a scene when one plays, and
    /// goes from one to the other in a single movement, so there is never a cut.
    /// </summary>
    [RequireComponent(typeof(Camera))]
    [DefaultExecutionOrder(100)] // after the player and the timeline have moved
    public sealed class CameraOperator : MonoBehaviour
    {
        /// <summary>60 degrees from top to bottom, and everything sharp.</summary>
        public const float PlayLens = 20.785f, PlayStop = 16f;
        private const float PlayFocus = 4f, SensorHeight = 24f;
        /// <summary>Softness is held to this share of the picture's height.</summary>
        private const float SoftestShare = 0.016f;

        public Transform eyes;
        public Shader depthOfField;

        private Camera _camera;
        private Material _focus;
        private Cinematic _scene;
        /// <summary>0 is the player's view, 1 the scene's.</summary>
        private float _share, _from, _to, _progress = 1f, _seconds = 1f;
        private float _focal = PlayLens, _distance = PlayFocus, _stop = PlayStop;

        /// <summary>How much of the picture belongs to the scene.</summary>
        public float Share => _share;

        private void Awake()
        {
            _camera = GetComponent<Camera>();
            _camera.depthTextureMode |= DepthTextureMode.Depth;
            _focus = new Material(depthOfField);
        }

        /// <summary>Moves over to a scene. With 0 seconds it is there at once, which only the first picture of the game is.</summary>
        public void Follow(Cinematic scene, float seconds)
        {
            _scene = scene;
            Blend(1f, seconds);
        }

        /// <summary>Goes back to the player's eyes, in as long as the way there needs to look calm.</summary>
        public void Release(float atLeast)
        {
            // shortcut: a straight line, which could cut the edge of a tall prop when a scene is skipped; take the camera path's router when rooms get inner walls
            float way = Vector3.Distance(transform.position, eyes.position) / 3f;
            float turn = Quaternion.Angle(transform.rotation, eyes.rotation) / 120f;
            Blend(0f, Mathf.Clamp(Mathf.Max(way, turn), atLeast, 1.8f));
        }

        private void Blend(float to, float seconds)
        {
            _from = _share;
            _to = to;
            _seconds = seconds;
            _progress = seconds > 0f ? 0f : 1f;
            if (seconds <= 0f) _share = to;
        }

        private void LateUpdate()
        {
            if (_progress < 1f)
            {
                _progress = Mathf.Min(1f, _progress + Time.deltaTime / _seconds);
                float t = _progress;
                // Speed and its change are both zero at either end.
                _share = Mathf.Lerp(_from, _to, t * t * t * (t * (6f * t - 15f) + 10f));
            }
            if (_scene == null || _share <= 0f)
            {
                transform.SetPositionAndRotation(eyes.position, eyes.rotation);
                (_focal, _distance, _stop) = (PlayLens, PlayFocus, PlayStop);
            }
            else
            {
                Lens lens = _scene.lens;
                transform.SetPositionAndRotation(
                    Vector3.Lerp(eyes.position, lens.transform.position, _share),
                    Quaternion.Slerp(eyes.rotation, lens.transform.rotation, _share));
                _focal = Mathf.Lerp(PlayLens, lens.focalLength, _share);
                _distance = Mathf.Lerp(PlayFocus, lens.focusDistance, _share);
                _stop = Mathf.Lerp(PlayStop, lens.aperture, _share);
            }
            _camera.fieldOfView = 2f * Mathf.Rad2Deg * Mathf.Atan(SensorHeight / 2f / _focal);
        }

        private void OnRenderImage(RenderTexture source, RenderTexture target)
        {
            // The circle of confusion of a thin lens, as a share of the sensor: Blur * |depth - focus| / depth.
            float focal = _focal / 1000f;
            float focus = Mathf.Max(_distance, 0.3f);
            float blur = focal * focal / _stop / (focus - focal) / (SensorHeight / 1000f);
            _focus.SetFloat("_Focus", focus);
            _focus.SetFloat("_Blur", 0.5f * blur * source.height);
            _focus.SetFloat("_Softest", SoftestShare * source.height);
            Graphics.Blit(source, target, _focus);
        }

        private void OnDestroy() => Destroy(_focus);
    }
}
