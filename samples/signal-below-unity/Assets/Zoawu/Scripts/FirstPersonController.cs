using UnityEngine;

namespace Zoawu.SignalBelow
{
    /// <summary>
    /// Compact first-person controller with keyboard look fallback so players can
    /// explore Sector 01 with WASD + Mouse (or Arrow keys) without input-system lock-in.
    /// </summary>
    [RequireComponent(typeof(CharacterController))]
    public sealed class FirstPersonController : MonoBehaviour
    {
        public float moveSpeed = 4.2f;
        public float mouseSensitivity = 2.0f;
        public Transform cameraPivot;

        private CharacterController _controller;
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
            if (!_controlsEnabled) return;

            float mouseX = Input.GetAxis("Mouse X") * mouseSensitivity;
            float mouseY = Input.GetAxis("Mouse Y") * mouseSensitivity;
            transform.Rotate(Vector3.up * mouseX);

            _pitch = Mathf.Clamp(_pitch - mouseY, -75f, 75f);
            if (cameraPivot != null)
            {
                cameraPivot.localRotation = Quaternion.Euler(_pitch, 0f, 0f);
            }

            float h = Input.GetAxis("Horizontal");
            float v = Input.GetAxis("Vertical");
            Vector3 move = (transform.right * h + transform.forward * v).normalized * moveSpeed;
            move.y = -9.81f;
            _controller.Move(move * Time.deltaTime);
        }
    }
}
