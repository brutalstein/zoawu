using System;
using System.Collections;
using System.IO;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Zoawu.SignalBelow
{
    /// <summary>
    /// Coordinates the "Signal Below — Sector 01" vertical slice loop:
    /// Intro cinematic camera (skippable) -> Restore Power -> Collect Keycard ->
    /// Unlock Security Door -> Reach Exit -> Outro cinematic & Restart.
    /// </summary>
    public sealed class SignalBelowGameManager : MonoBehaviour
    {
        public FirstPersonController playerController;
        public Camera gameplayCamera;
        public Camera cinematicCamera;
        public Transform powerTerminal;
        public Light powerIndicatorLight;
        public GameObject keycardObject;
        public Transform securityDoor;
        public Transform exitZone;

        public float interactDistance = 2.8f;

        private bool _inIntro = true;
        private bool _inOutro;
        private float _cinematicTimer;
        private bool _powerRestored;
        private bool _hasKeycard;
        private bool _doorOpened;
        private bool _autoInteract;
        private Vector3 _doorClosedPos;
        private Vector3 _doorOpenPos;
        private string _subtitle = "SECTOR 01 — BACKUP POWER OFFLINE. PRESS [SPACE] TO SKIP INTRO.";
        private string _prompt = "";

        private void Start()
        {
            if (securityDoor != null)
            {
                _doorClosedPos = securityDoor.position;
                _doorOpenPos = _doorClosedPos + new Vector3(1.35f, 0f, 0f);
            }

            BeginIntroCinematic();

            string[] args = Environment.GetCommandLineArgs();
            int capture = Array.IndexOf(args, "-zoawu-playthrough");
            if (capture >= 0 && capture + 1 < args.Length) StartCoroutine(PlayThrough(args[capture + 1]));
        }

        /// <summary>
        /// Build proof: walks the player through the whole loop with real collisions and the normal
        /// interaction code, saves frames, and exits with 0 only if the ending is reached.
        /// </summary>
        private IEnumerator PlayThrough(string directory)
        {
            Application.runInBackground = true;
            yield return new WaitForSecondsRealtime(3f);
            yield return Capture(directory, "intro.png");
            EndIntroCinematic();
            yield return new WaitForSecondsRealtime(1f);
            yield return Capture(directory, "play.png");

            yield return WalkTo(powerTerminal.position);
            _autoInteract = true;
            yield return new WaitUntil(() => _powerRestored || !_autoInteract);
            yield return WalkTo(keycardObject.transform.position);
            _autoInteract = true;
            yield return new WaitUntil(() => _hasKeycard || !_autoInteract);
            yield return WalkTo(_doorClosedPos);
            _autoInteract = true;
            yield return new WaitUntil(() => _doorOpened || !_autoInteract);
            yield return new WaitForSecondsRealtime(1.5f);
            yield return WalkTo(exitZone.position);
            yield return new WaitForSecondsRealtime(1f);
            yield return Capture(directory, "ending.png");
            Application.Quit(_inOutro ? 0 : 1);
        }

        private static IEnumerator Capture(string directory, string file)
        {
            ScreenCapture.CaptureScreenshot(Path.Combine(directory, file));
            yield return new WaitForSecondsRealtime(0.5f);
        }

        /// <summary>Stops inside interaction range, at the ending, or after 5 s when something blocks the way.</summary>
        private IEnumerator WalkTo(Vector3 target)
        {
            CharacterController body = playerController.GetComponent<CharacterController>();
            float range = target == exitZone.position ? 0.3f : 1.4f;
            for (float t = 0f; t < 5f && !_inOutro; t += Time.deltaTime)
            {
                Vector3 way = target - body.transform.position;
                way.y = 0f;
                if (way.magnitude < range) break;
                body.Move(way.normalized * (playerController.moveSpeed * Time.deltaTime));
                yield return null;
            }
        }

        private bool InteractPressed()
        {
            bool pressed = _autoInteract || Input.GetKeyDown(KeyCode.E);
            _autoInteract = false;
            return pressed;
        }

        private void BeginIntroCinematic()
        {
            _inIntro = true;
            _inOutro = false;
            _cinematicTimer = 0f;
            if (playerController != null) playerController.SetControlsEnabled(false);
            if (gameplayCamera != null) gameplayCamera.enabled = false;
            if (cinematicCamera != null) cinematicCamera.enabled = true;
        }

        private void EndIntroCinematic()
        {
            _inIntro = false;
            if (cinematicCamera != null) cinematicCamera.enabled = false;
            if (gameplayCamera != null) gameplayCamera.enabled = true;
            if (playerController != null) playerController.SetControlsEnabled(true);
            _subtitle = "OBJECTIVE: RESTORE POWER AT THE TERMINAL, COLLECT KEYCARD, UNLOCK EXIT DOOR.";
        }

        private void BeginOutroCinematic()
        {
            _inOutro = true;
            _cinematicTimer = 0f;
            if (playerController != null) playerController.SetControlsEnabled(false);
            if (gameplayCamera != null) gameplayCamera.enabled = false;
            if (cinematicCamera != null) cinematicCamera.enabled = true;
            _subtitle = "SECTOR 01 CLEARED — SIGNAL RESTORED. PRESS [R] TO RESTART OR [ESC] TO QUIT.";
        }

        private void Update()
        {
            if (Input.GetKeyDown(KeyCode.R))
            {
                SceneManager.LoadScene(SceneManager.GetActiveScene().buildIndex);
                return;
            }

            if (_inIntro)
            {
                _cinematicTimer += Time.deltaTime;
                if (cinematicCamera != null)
                {
                    float t = Mathf.Clamp01(_cinematicTimer / 4.5f);
                    cinematicCamera.transform.position = Vector3.Lerp(
                        new Vector3(-3.0f, 2.3f, -2.2f),
                        new Vector3(0.0f, 1.8f, -1.6f),
                        t
                    );
                    if (securityDoor != null)
                    {
                        cinematicCamera.transform.LookAt(securityDoor.position + Vector3.up * 1.0f);
                    }
                }

                if (_cinematicTimer >= 4.5f || Input.GetKeyDown(KeyCode.Space) || Input.GetKeyDown(KeyCode.Escape))
                {
                    EndIntroCinematic();
                }
                return;
            }

            if (_inOutro)
            {
                _cinematicTimer += Time.deltaTime;
                if (cinematicCamera != null && securityDoor != null)
                {
                    cinematicCamera.transform.position = securityDoor.position + new Vector3(0f, 2.2f, -3.2f);
                    cinematicCamera.transform.LookAt(securityDoor.position + Vector3.up * 1.1f);
                }
                if (Input.GetKeyDown(KeyCode.Escape))
                {
                    Application.Quit();
                }
                return;
            }

            if (_doorOpened && securityDoor != null)
            {
                securityDoor.position = Vector3.MoveTowards(
                    securityDoor.position,
                    _doorOpenPos,
                    2.2f * Time.deltaTime
                );
            }

            EvaluateInteractions();
        }

        private void EvaluateInteractions()
        {
            _prompt = "";
            if (playerController == null) return;
            Vector3 pPos = playerController.transform.position;

            if (!_powerRestored && powerTerminal != null && Vector3.Distance(pPos, powerTerminal.position) <= interactDistance)
            {
                _prompt = "[E] Restore Backup Power";
                if (InteractPressed())
                {
                    _powerRestored = true;
                    if (powerIndicatorLight != null) powerIndicatorLight.color = new Color(0.15f, 0.9f, 0.45f);
                    _subtitle = "BACKUP POWER ONLINE. RETRIEVE THE ACCESS KEYCARD.";
                }
                return;
            }

            if (!_hasKeycard && keycardObject != null && keycardObject.activeSelf && Vector3.Distance(pPos, keycardObject.transform.position) <= interactDistance)
            {
                _prompt = "[E] Collect Access Keycard";
                if (InteractPressed())
                {
                    _hasKeycard = true;
                    keycardObject.SetActive(false);
                    _subtitle = _powerRestored
                        ? "KEYCARD COLLECTED. UNLOCK THE SECURITY DOOR."
                        : "KEYCARD COLLECTED. POWER IS STILL OFFLINE — USE THE TERMINAL.";
                }
                return;
            }

            if (!_doorOpened && securityDoor != null && Vector3.Distance(pPos, securityDoor.position) <= interactDistance)
            {
                if (_powerRestored && _hasKeycard)
                {
                    _prompt = "[E] Unlock Security Door";
                    if (InteractPressed())
                    {
                        _doorOpened = true;
                        _subtitle = "SECURITY DOOR UNLOCKED. PROCEED THROUGH THE EXIT.";
                    }
                }
                else
                {
                    _prompt = "LOCKED — Requires Backup Power + Access Keycard";
                }
                return;
            }

            if (_doorOpened && exitZone != null && Vector3.Distance(pPos, exitZone.position) <= 1.8f)
            {
                BeginOutroCinematic();
            }
        }

        private void OnGUI()
        {
            GUIStyle boxStyle = new GUIStyle(GUI.skin.box)
            {
                fontSize = 15,
                alignment = TextAnchor.MiddleCenter,
                wordWrap = true
            };

            GUI.Box(new Rect(20, 16, 440, 56),
                $"ZOAWU // SIGNAL BELOW (SECTOR 01)\nPower: {(_powerRestored ? "ONLINE" : "OFFLINE")}   |   Keycard: {(_hasKeycard ? "YES" : "NO")}   |   Door: {(_doorOpened ? "OPEN" : "LOCKED")}",
                boxStyle);

            if (!string.IsNullOrEmpty(_prompt))
            {
                GUI.Box(new Rect((Screen.width - 360) * 0.5f, Screen.height * 0.56f, 360, 40), _prompt, boxStyle);
            }

            GUI.Box(new Rect((Screen.width - 760) * 0.5f, Screen.height - 68, 760, 48), _subtitle, boxStyle);
        }
    }
}
