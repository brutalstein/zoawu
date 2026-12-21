using UnityEngine;

namespace Zoawu.Game
{
    /// <summary>
    /// Compact first-person controller with keyboard look fallback so players can
    /// explore the room with WASD + Mouse (or Arrow keys) without input-system lock-in.
    /// </summary>
    [RequireComponent(typeof(CharacterController))]
    public sealed class FirstPersonController : MonoBehaviour
    {
        public float moveSpeed = 4.2f;
        /// <summary>In m/s². Without it the view would jump at every start and stop, also where a scene takes over from a walking player.</summary>
        public float acceleration = 20f;
        public float mouseSensitivity = 2.0f;
        public Transform cameraPivot;

        /// <summary>For the automatic playthrough: a key or a mouse that is touched meanwhile changes nothing.</summary>
        [System.NonSerialized] public bool ignoresInput;
        /// <summary>The velocity that the automatic playthrough wants in place of the keys.</summary>
        [System.NonSerialized] public Vector3 autoWalk;

        private CharacterController _controller;
        private Vector3 _velocity;
        private float _pitch;
        private bool _controlsEnabled;

        private void Awake()
        {
            _controller = GetComponent<CharacterController>();
        }

        public void SetControlsEnabled(bool enabled)
        {
            _controlsEnabled = enabled;
            Cursor.lockState = enabled ? CursorLockMode.Locked : CursorLockMode.None;
            Cursor.visible = !enabled;
        }

        private void Update()
        {
            Vector3 wanted = _controlsEnabled ? Steer() : Vector3.zero;
            _velocity = Vector3.MoveTowards(_velocity, wanted, acceleration * Time.deltaTime);
            _controller.Move((_velocity + Vector3.down * 9.81f) * Time.deltaTime);
        }

        /// <summary>Turns the view and returns where the player wants to go, in m/s.</summary>
        private Vector3 Steer()
        {
            if (ignoresInput) return autoWalk;

            float mouseX = Input.GetAxis("Mouse X") * mouseSensitivity;
            float mouseY = Input.GetAxis("Mouse Y") * mouseSensitivity;
            transform.Rotate(Vector3.up * mouseX);

            _pitch = Mathf.Clamp(_pitch - mouseY, -75f, 75f);
            if (cameraPivot != null)
            {
                cameraPivot.localRotation = Quaternion.Euler(_pitch, 0f, 0f);
            }

            float h = Input.GetAxisRaw("Horizontal");
            float v = Input.GetAxisRaw("Vertical");
            return Vector3.ClampMagnitude(transform.right * h + transform.forward * v, 1f) * moveSpeed;
        }
    }
}
